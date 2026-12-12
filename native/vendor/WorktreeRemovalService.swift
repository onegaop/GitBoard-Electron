import CryptoKit
import Darwin
import Foundation

enum WorktreeRemovalService {
    enum State: Equatable, Sendable {
        case eligible
        case staleRecordEligible
        case staleRecoveryRequired
        case staleCleanupFailed
        case primary
        case detachedHistoryUnverified
        case detachedRecoveryFailed
        case dirty(tracked: Int, untracked: Int, ignored: Int, paths: [String] = [])
        case unavailable
        case locked
        case gitRefused
        case planChanged
        case planTooLarge

        var label: String {
            switch self {
            case .eligible: "可删除"
            case .staleRecordEligible: "可删除失联工作树"
            case .staleRecoveryRequired: "登记未自动恢复，已保留恢复备份"
            case .staleCleanupFailed: "失联登记已移除，但元数据清理未完成"
            case .primary: "主工作树不可删除"
            case .detachedHistoryUnverified: "无法核验工作树的本地历史"
            case .detachedRecoveryFailed: "无法保留工作树的本地提交，未清理"
            case let .dirty(tracked, untracked, ignored, _):
                [(tracked, "项改动"), (untracked, "项未跟踪"), (ignored, "项被忽略")]
                    .filter { $0.0 > 0 }.map { "\($0.0) \($0.1)" }.joined(separator: " · ")
            case .unavailable: "工作树失联或已变化"
            case .locked: "工作树已锁定"
            case .gitRefused: "Git 拒绝删除"
            case .planChanged: "内容有变化，未删除。请核对更新后的清单。"
            case .planTooLarge: "本地项目太多，无法完整列出，未删除"
            }
        }
    }

    private struct RegisteredTree: Equatable {
        var path = ""
        var commit = ""
        var branch = ""
        var locked = false
        var prunable = false
        var detached = false
    }

    private struct Record: Equatable {
        let commonDir: String
        let path: String
        let device: dev_t
        let inode: ino_t
    }

    private struct WorktreeHistory: Equatable {
        let headLog: Data?
        let previousHead: Data?
        let commits: Set<String>
    }

    private enum RetainedHistory: Equatable {
        case localBranch
        case detached(WorktreeHistory)
        case stale(WorktreeHistory)

        var privateHistory: WorktreeHistory? {
            switch self {
            case .localBranch: nil
            case let .detached(history), let .stale(history): history
            }
        }
    }

    struct RemovalItem: Codable, Equatable {
        let path: String
        let kind: String
    }

    struct RemovalPlan: Codable {
        let token: String
        let items: [RemovalItem]
        let preservesDetachedHistory: Bool
    }

    private struct ReviewedItem: Equatable {
        let item: RemovalItem
        let stamp: String
    }

    private struct VerifiedTarget: Equatable {
        let tree: RegisteredTree
        let history: RetainedHistory
        let primaryPath: String
        let staleRecord: Record?
        let ignored: [ReviewedItem]
        let checkoutStamp: String

        var plan: RemovalPlan {
            var fields = [tree.path, tree.commit, tree.branch, checkoutStamp]
            if let record = staleRecord {
                fields += [record.path, "\(record.device):\(record.inode)"]
            }
            if let history = history.privateHistory {
                fields += [history.headLog?.base64EncodedString() ?? "", history.previousHead?.base64EncodedString() ?? ""]
            }
            fields += ignored.flatMap { [$0.item.path, $0.item.kind, $0.stamp] }
            let data = Data(fields.joined(separator: "\0").utf8)
            return RemovalPlan(token: SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined(),
                               items: ignored.map(\.item), preservesDetachedHistory: tree.detached && staleRecord == nil)
        }

        var permission: State { staleRecord == nil ? .eligible : .staleRecordEligible }
    }

    private struct GitResult {
        let code: Int32
        let output: Data
        var text: String { String(decoding: output, as: UTF8.self) }
        var succeeded: Bool { code == 0 }
    }

    private enum Refusal: Error {
        case state(State)
    }

    // Serializes proof-and-remove sequences so two views cannot remove concurrently.
    private static let lock = NSLock()

    static func inspect(repo: String, worktree: String, staleOnly: Bool) -> (State, RemovalPlan?) {
        do {
            let target = try verifyLocal(repo: repo, worktree: worktree)
            guard (target.staleRecord != nil) == staleOnly else { return (.unavailable, nil) }
            return (target.permission, target.plan)
        } catch Refusal.state(let state) {
            return (state, nil)
        } catch {
            return (.unavailable, nil)
        }
    }

    static func remove(repo: String, worktree: String, staleOnly: Bool, token: String) -> State {
        lock.lock()
        defer { lock.unlock() }
        do {
            let checked = try verifyLocal(repo: repo, worktree: worktree)
            guard (checked.staleRecord != nil) == staleOnly else { return .unavailable }
            guard checked.plan.token == token else { return .planChanged }
            // Recheck the directory, HEAD, index and named branch before removing the worktree.
            let current = try verifyLocal(repo: repo, worktree: worktree)
            guard checked == current else { return .planChanged }
            // A detached checkout or a stale record's reflog can be the last reference
            // to unpublished commits. Keep them in the repository before removing it.
            if let history = current.history.privateHistory {
                guard (try? preserveWorktreeCommits(history, at: current.primaryPath)) == true else {
                    return .detachedRecoveryFailed
                }
            }
            if let record = current.staleRecord {
                return removeVerifiedStaleRecord(record, target: current)
            }
            if current.tree.detached {
                guard try verifyLocal(repo: repo, worktree: worktree) == current else { return .planChanged }
            }
            let result = try git(current.primaryPath, ["worktree", "remove", "--", current.tree.path], timeout: 20)
            return result.succeeded ? .eligible : .gitRefused
        } catch Refusal.state(let state) {
            return state
        } catch {
            return .unavailable
        }
    }

    private static func verifyLocal(repo: String, worktree: String) throws -> VerifiedTarget {
        let list = try git(repo, ["worktree", "list", "--porcelain", "-z"])
        guard list.succeeded else { throw Refusal.state(.unavailable) }
        let trees = parseWorktrees(list.output)
        let path = standardized(worktree)
        guard let index = trees.firstIndex(where: { standardized($0.path) == path }) else {
            throw Refusal.state(.unavailable)
        }
        guard index > 0 else { throw Refusal.state(.primary) }
        let tree = trees[index]
        guard !tree.locked else { throw Refusal.state(.locked) }
        guard !tree.path.isEmpty, validObjectID(tree.commit) else { throw Refusal.state(.unavailable) }
        if tree.prunable || !FileManager.default.fileExists(atPath: tree.path) {
            guard tree.prunable, parentProvesPathAbsent(tree.path) else { throw Refusal.state(.unavailable) }
            let primary = trees[0].path
            let record = try verifyWorktreeRecord(tree, primaryPath: primary)
            guard tree.detached || tree.branch.hasPrefix("refs/heads/") else {
                throw Refusal.state(.unavailable)
            }
            let history = try readWorktreeHistory(recordPath: record.path, tree: tree)
            guard try hasAllWorktreeCommits(history, at: primary) else {
                throw Refusal.state(.detachedHistoryUnverified)
            }
            // This removes only a registration for a provably absent directory.
            // Worktree publication is unrelated: no branch, ref or checkout is being deleted.
            return VerifiedTarget(tree: tree, history: .stale(history),
                                  primaryPath: primary, staleRecord: record, ignored: [], checkoutStamp: "")
        }
        guard tree.detached || tree.branch.hasPrefix("refs/heads/") else {
            throw Refusal.state(.unavailable)
        }
        let top = try git(tree.path, ["rev-parse", "--show-toplevel"])
        guard top.succeeded, standardized(top.text.trimmingCharacters(in: .newlines)) == path else {
            throw Refusal.state(.unavailable)
        }
        let treeCommon = try git(tree.path, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
        let repoCommon = try git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
        guard treeCommon.succeeded, repoCommon.succeeded, !treeCommon.output.isEmpty,
              standardized(treeCommon.text.trimmingCharacters(in: .newlines))
                == standardized(repoCommon.text.trimmingCharacters(in: .newlines))
        else { throw Refusal.state(.unavailable) }
        let head = try git(tree.path, ["symbolic-ref", "--quiet", "HEAD"])
        let commit = try git(tree.path, ["rev-parse", "--verify", "HEAD"])
        let headMatches = tree.detached
            ? head.code == 1 && head.output.isEmpty && tree.branch.isEmpty
            : head.succeeded && head.text.trimmingCharacters(in: .newlines) == tree.branch
        guard headMatches, commit.succeeded, commit.text.trimmingCharacters(in: .newlines) == tree.commit
        else { throw Refusal.state(.unavailable) }
        let status = try git(tree.path, ["status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all", "--ignore-submodules=none"])
        guard status.succeeded else { throw Refusal.state(.unavailable) }
        var ignored: [ReviewedItem] = []
        if !status.output.isEmpty {
            var tracked = 0, untracked = 0
            var paths: [String] = []
            var records = status.output.split(separator: 0).makeIterator()
            while let record = records.next() {
                let code = Array(record.prefix(2))
                guard code.count == 2, record.count > 3, record.dropFirst(2).first == 32 else {
                    throw Refusal.state(.unavailable)
                }
                let entry = record.dropFirst(3)
                if code == [33, 33] {
                    guard ignored.count < 256, entry.count <= 1024,
                          let name = String(bytes: entry, encoding: .utf8) else {
                        throw Refusal.state(.planTooLarge)
                    }
                    ignored.append(try reviewedIgnoredItem(name, at: tree.path))
                    continue
                }
                if paths.count < 12 { paths.append(String(decoding: entry.prefix(1024), as: UTF8.self)) }
                if code == [63, 63] { untracked += 1 }
                else {
                    tracked += 1
                    // In porcelain -z a rename/copy has a second, NUL-delimited source path.
                    if code.contains(82) || code.contains(67) { _ = records.next() }
                }
            }
            if tracked + untracked > 0 {
                throw Refusal.state(.dirty(tracked: tracked, untracked: untracked, ignored: 0, paths: paths))
            }
        }

        var info = stat()
        guard lstat(tree.path, &info) == 0, info.st_mode & S_IFMT == S_IFDIR else {
            throw Refusal.state(.unavailable)
        }
        let primary = trees[0].path
        let history: RetainedHistory
        if tree.detached {
            let record = try verifyWorktreeRecord(tree, primaryPath: primary)
            let snapshot = try readWorktreeHistory(recordPath: record.path, tree: tree)
            guard try hasAllWorktreeCommits(snapshot, at: primary) else {
                throw Refusal.state(.detachedHistoryUnverified)
            }
            history = .detached(snapshot)
        } else {
            history = .localBranch
        }
        return VerifiedTarget(tree: tree, history: history,
                              primaryPath: primary, staleRecord: nil,
                              ignored: ignored.sorted { $0.item.path < $1.item.path },
                              checkoutStamp: "\(info.st_dev):\(info.st_ino)")
    }

    private static func reviewedIgnoredItem(_ entry: String, at path: String) throws -> ReviewedItem {
        let relative = entry.hasSuffix("/") ? String(entry.dropLast()) : entry
        let components = relative.split(separator: "/", omittingEmptySubsequences: false)
        guard !components.isEmpty, components.allSatisfy({ !$0.isEmpty && $0 != "." && $0 != ".." }) else {
            throw Refusal.state(.unavailable)
        }
        var info = stat()
        guard lstat(path + "/" + relative, &info) == 0 else { throw Refusal.state(.planChanged) }
        let mode = info.st_mode & S_IFMT
        let kind = mode == S_IFLNK ? "link" : mode == S_IFDIR ? "directory" : "file"
        let stamp = "\(info.st_dev):\(info.st_ino):\(info.st_size):\(info.st_mtimespec.tv_sec):\(info.st_mtimespec.tv_nsec)"
        return ReviewedItem(item: RemovalItem(path: entry, kind: kind), stamp: stamp)
    }

    private static func hasAllWorktreeCommits(_ history: WorktreeHistory, at path: String) throws -> Bool {
        let ids = history.commits.sorted()
        let input = Data((ids.joined(separator: "\n") + "\n").utf8)
        let result = try git(path, ["cat-file", "--batch-check=%(objectname) %(objecttype)"], input: input)
        return result.succeeded && result.text.split(separator: "\n").map(String.init)
            == ids.map { $0 + " commit" }
    }

    private static func preserveWorktreeCommits(_ history: WorktreeHistory, at path: String) throws -> Bool {
        let prefix = "refs/gitboard/recovery/" + UUID().uuidString.lowercased() + "/"
        let creates = history.commits.sorted().map { "create " + prefix + $0 + " " + $0 }
        let commands = ["start"] + creates + ["prepare", "commit"]
        let input = Data((commands.joined(separator: "\n") + "\n").utf8)
        return try git(path, ["update-ref", "--stdin"], input: input).succeeded
    }

    private static func readWorktreeHistory(recordPath: String, tree: RegisteredTree) throws -> WorktreeHistory {
        let failure = Refusal.state(.detachedHistoryUnverified)
        let commit = tree.commit
        let expectedHead = tree.detached ? commit : "ref: " + tree.branch
        guard let head = boundedRecordFile(recordPath + "/HEAD", maxBytes: 4096),
              String(decoding: head, as: UTF8.self).trimmingCharacters(in: .newlines) == expectedHead
        else { throw failure }

        let logDirectory = recordPath + "/logs"
        var directoryInfo = stat()
        var log: Data?
        if lstat(logDirectory, &directoryInfo) == 0 {
            guard directoryInfo.st_mode & S_IFMT == S_IFDIR else { throw failure }
            var logInfo = stat()
            let path = logDirectory + "/HEAD"
            if lstat(path, &logInfo) == 0 {
                guard let bytes = boundedRecordFile(path, maxBytes: 262144), bytes.last == 10 else {
                    throw failure
                }
                log = bytes
            } else if errno != ENOENT { throw failure }
        } else if errno != ENOENT {
            throw failure
        }
        guard !tree.detached || log != nil else { throw failure }

        var commits: Set<String> = [commit]
        var last: String?
        for entry in (log ?? Data()).split(separator: 10) {
            let fields = entry.split(separator: 32, maxSplits: 2, omittingEmptySubsequences: false)
            guard fields.count == 3 else { throw failure }
            let old = String(decoding: fields[0], as: UTF8.self)
            let new = String(decoding: fields[1], as: UTF8.self)
            guard validObjectID(old), validObjectID(new), old.count == commit.count, new.count == commit.count,
                  new.contains(where: { $0 != "0" }) else { throw failure }
            if old.contains(where: { $0 != "0" }) { commits.insert(old) }
            commits.insert(new)
            last = new
            guard commits.count <= 128 else { throw failure }
        }
        if tree.detached && last != commit { throw failure }

        let previousPath = recordPath + "/ORIG_HEAD"
        var metadata = stat()
        let previous: Data?
        if lstat(previousPath, &metadata) == 0 {
            guard let data = boundedRecordFile(previousPath, maxBytes: 256) else { throw failure }
            let id = String(decoding: data, as: UTF8.self).trimmingCharacters(in: .newlines)
            guard validObjectID(id), id.count == commit.count, id.contains(where: { $0 != "0" }) else { throw failure }
            commits.insert(id)
            previous = data
        } else {
            guard errno == ENOENT else { throw failure }
            previous = nil
        }
        // Worktree-private refs could still anchor commits not listed in the HEAD reflog.
        // Treat any entries there as unknown and leave such registrations alone.
        for folder in ["/refs", "/logs/refs"] {
            let directory = recordPath + folder
            if lstat(directory, &metadata) == 0 {
                guard metadata.st_mode & S_IFMT == S_IFDIR,
                      let contents = try? FileManager.default.contentsOfDirectory(atPath: directory),
                      contents.isEmpty else { throw failure }
            } else if errno != ENOENT {
                throw failure
            }
        }
        return WorktreeHistory(headLog: log, previousHead: previous, commits: commits)
    }

    private static func boundedRecordFile(_ path: String, maxBytes: Int) -> Data? {
        let fd = open(path, O_RDONLY | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK)
        guard fd >= 0 else { return nil }
        let file = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? file.close() }
        var metadata = stat()
        guard fstat(fd, &metadata) == 0, metadata.st_mode & S_IFMT == S_IFREG,
              (1...off_t(maxBytes)).contains(metadata.st_size),
              let data = try? file.read(upToCount: maxBytes + 1), data.count == Int(metadata.st_size) else { return nil }
        return data
    }

    /// Prove absence even when a temporary checkout's entire parent hierarchy is gone.
    /// An inaccessible ancestor, network/mount path or dangling symlink is not proof.
    private static func parentProvesPathAbsent(_ path: String) -> Bool {
        guard path.hasPrefix("/"), !path.hasSuffix("/"),
              URL(fileURLWithPath: path).standardizedFileURL.path == path,
              !["/Volumes", "/Network", "/net", "/automount"].contains(where: {
                  path == $0 || path.hasPrefix($0 + "/")
              }) else { return false }
        var candidate = URL(fileURLWithPath: path)
        while candidate.path != "/" {
            let parent = candidate.deletingLastPathComponent()
            guard parent.path != "/", !parent.path.isEmpty else { return false }
            var parentState = stat()
            if lstat(parent.path, &parentState) == -1 {
                guard errno == ENOENT else { return false }
                candidate = parent
                continue
            }
            guard parentState.st_mode & S_IFMT == S_IFDIR,
                  physicalPath(parent.path) == parent.path,
                  let volume = try? parent.resourceValues(forKeys: [.volumeIsLocalKey, .volumeIsInternalKey]),
                  volume.volumeIsLocal == true, volume.volumeIsInternal == true else { return false }
            let directory = open(parent.path, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
            guard directory >= 0 else { return false }
            defer { close(directory) }
            var identity = stat()
            guard fstat(directory, &identity) == 0, identity.st_dev == parentState.st_dev,
                  identity.st_ino == parentState.st_ino else { return false }
            var metadata = stat()
            return fstatat(directory, candidate.lastPathComponent, &metadata, AT_SYMLINK_NOFOLLOW) == -1
                && errno == ENOENT
        }
        return false
    }

    private static func physicalPath(_ path: String) -> String? {
        guard let resolved = realpath(path, nil) else { return nil }
        defer { free(resolved) }
        return String(validatingUTF8: resolved)
    }

    private static func statAt(_ path: String, mode: mode_t) -> stat? {
        var metadata = stat()
        guard lstat(path, &metadata) == 0, metadata.st_mode & S_IFMT == mode else { return nil }
        return metadata
    }

    private static func verifyWorktreeRecord(_ tree: RegisteredTree, primaryPath: String) throws -> Record {
        let commonDirResult = try git(primaryPath, ["rev-parse", "--path-format=absolute", "--git-common-dir"])
        guard commonDirResult.succeeded, commonDirResult.text.hasPrefix("/"),
              let commonDir = physicalPath(commonDirResult.text.trimmingCharacters(in: .newlines)) else {
            throw Refusal.state(.unavailable)
        }
        let adminRoot = URL(fileURLWithPath: commonDir, isDirectory: true).appendingPathComponent("worktrees")
        guard statAt(adminRoot.path, mode: S_IFDIR) != nil else { throw Refusal.state(.unavailable) }
        let expected = URL(fileURLWithPath: tree.path, isDirectory: true).appendingPathComponent(".git")
        let entries = try FileManager.default.contentsOfDirectory(at: adminRoot, includingPropertiesForKeys: nil)
        let matches: [Record] = entries.compactMap { entry in
            let link = entry.appendingPathComponent("gitdir")
            guard let identity = statAt(entry.path, mode: S_IFDIR),
                  let file = statAt(link.path, mode: S_IFREG), (1...65536).contains(file.st_size),
                  let value = try? String(contentsOf: link, encoding: .utf8) else { return nil }
            let target = value.hasSuffix("\n") ? String(value.dropLast()) : value
            let linkTarget = URL(fileURLWithPath: target, relativeTo: entry.appendingPathComponent("", isDirectory: true))
                .standardizedFileURL.path
            guard linkTarget == expected.standardizedFileURL.path else { return nil }
            return Record(commonDir: commonDir, path: entry.path, device: identity.st_dev, inode: identity.st_ino)
        }
        guard matches.count == 1, let record = matches.first,
              statAt(record.path + "/index", mode: S_IFREG) != nil else { throw Refusal.state(.unavailable) }
        // Preserve metadata needed to resume interrupted operations, even when no folder is present.
        for marker in ["locked", "index.lock", "MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD",
                       "BISECT_START", "rebase-merge", "rebase-apply", "sequencer"] {
            var metadata = stat()
            guard lstat(record.path + "/" + marker, &metadata) == -1, errno == ENOENT else {
                throw Refusal.state(.unavailable)
            }
        }
        let context = ["--git-dir=" + record.path, "--work-tree=" + primaryPath]
        let head = try git(primaryPath, context + ["symbolic-ref", "--quiet", "HEAD"])
        let commit = try git(primaryPath, context + ["rev-parse", "--verify", "HEAD"])
        let common = try git(primaryPath, context + ["rev-parse", "--path-format=absolute", "--git-common-dir"])
        let headMatches = tree.detached
            ? head.code == 1 && head.output.isEmpty && tree.branch.isEmpty
            : head.succeeded && head.text.trimmingCharacters(in: .newlines) == tree.branch
        guard headMatches, commit.succeeded, commit.text.trimmingCharacters(in: .newlines) == tree.commit,
              common.succeeded, physicalPath(common.text.trimmingCharacters(in: .newlines)) == commonDir else {
            throw Refusal.state(.unavailable)
        }
        let index = try git(primaryPath, context + ["diff", "--cached", "--name-only", "-z", "--no-ext-diff",
                                                       "--ignore-submodules=none", tree.commit, "--"])
        guard index.succeeded else { throw Refusal.state(.unavailable) }
        let staged = index.output.split(separator: 0).count
        if staged > 0 { throw Refusal.state(.dirty(tracked: staged, untracked: 0, ignored: 0)) }
        return record
    }

    private static func removeVerifiedStaleRecord(_ record: Record, target: VerifiedTarget) -> State {
        let worktree = target.tree.path
        let checkpoint = URL(fileURLWithPath: record.commonDir, isDirectory: true)
            .appendingPathComponent("gitboard-stale-" + UUID().uuidString, isDirectory: true)
        let saved = checkpoint.appendingPathComponent(URL(fileURLWithPath: record.path).lastPathComponent)
        guard mkdir(checkpoint.path, 0o700) == 0 else { return .gitRefused }
        // Remove the empty checkpoint on success or after restoring a revived registration.
        var keepCheckpoint = false
        defer { if !keepCheckpoint { _ = rmdir(checkpoint.path) } }
        guard parentProvesPathAbsent(worktree),
              let before = statAt(record.path, mode: S_IFDIR),
              before.st_dev == record.device, before.st_ino == record.inode else { return .unavailable }
        // Unlike git worktree remove, this cannot delete a directory that has just reappeared.
        // Moving precisely one registration out of worktrees is sufficient to remove it from Git's list.
        guard renamex_np(record.path, saved.path, UInt32(RENAME_EXCL)) == 0 else { return .gitRefused }
        if let after = statAt(saved.path, mode: S_IFDIR),
           after.st_dev == record.device, after.st_ino == record.inode,
           staleHistoryUnchanged(target, at: saved.path), parentProvesPathAbsent(worktree) {
            // The exact verified metadata is now isolated in a fresh private directory.
            // Since the registered checkout is still absent, remove only that metadata.
            do {
                try FileManager.default.removeItem(at: saved)
                return rmdir(checkpoint.path) == 0 ? .staleRecordEligible : .staleCleanupFailed
            } catch {
                // Never restore a partially removed registration.
                keepCheckpoint = true
                return .staleCleanupFailed
            }
        }
        if renamex_np(saved.path, record.path, UInt32(RENAME_EXCL)) == 0 { return .unavailable }
        keepCheckpoint = true
        return .staleRecoveryRequired
    }

    private static func staleHistoryUnchanged(_ target: VerifiedTarget, at path: String) -> Bool {
        guard case let .stale(history) = target.history else { return true }
        return (try? readWorktreeHistory(recordPath: path, tree: target.tree)) == history
    }

    private static func parseWorktrees(_ data: Data) -> [RegisteredTree] {
        var trees: [RegisteredTree] = []
        var tree = RegisteredTree()
        for field in String(decoding: data, as: UTF8.self).split(separator: "\0", omittingEmptySubsequences: false) {
            if field.isEmpty {
                if !tree.path.isEmpty { trees.append(tree) }
                tree = RegisteredTree()
            } else if field.hasPrefix("worktree ") {
                tree.path = String(field.dropFirst(9))
            } else if field.hasPrefix("HEAD ") {
                tree.commit = String(field.dropFirst(5))
            } else if field.hasPrefix("branch ") {
                tree.branch = String(field.dropFirst(7))
            } else if field == "detached" {
                tree.detached = true
            } else if field == "locked" || field.hasPrefix("locked ") {
                tree.locked = true
            } else if field == "prunable" || field.hasPrefix("prunable ") {
                tree.prunable = true
            }
        }
        return trees
    }

    private static func standardized(_ path: String) -> String {
        URL(fileURLWithPath: path, isDirectory: true).standardizedFileURL.resolvingSymlinksInPath().path
    }

    private static func validObjectID(_ value: String) -> Bool {
        (value.count == 40 || value.count == 64) && value.utf8.allSatisfy {
            (48...57).contains($0) || (97...102).contains($0)
        }
    }

    private static func git(_ path: String, _ args: [String], timeout: Double = 6, input: Data? = nil) throws -> GitResult {
        try GitProcessPool.runSync { try runGit(path, args, timeout: timeout, input: input) }
    }

    private static func runGit(_ path: String, _ args: [String], timeout: Double, input: Data?) throws -> GitResult {
        // A temporary file avoids pipe backpressure if an ignored/untracked tree is large.
        let output = FileManager.default.temporaryDirectory.appendingPathComponent("gitboard-git-\(UUID())")
        guard FileManager.default.createFile(atPath: output.path, contents: nil, attributes: [.posixPermissions: 0o600]) else {
            throw Refusal.state(.unavailable)
        }
        defer { try? FileManager.default.removeItem(at: output) }
        let handle = try FileHandle(forWritingTo: output)
        defer { try? handle.close() }
        let process = Process()
        let finished = DispatchSemaphore(value: 0)
        process.executableURL = URL(fileURLWithPath: "/usr/bin/git")
        process.arguments = ["--no-optional-locks", "-C", path] + args
        let inputURL = input.map { _ in output.appendingPathExtension("stdin") }
        defer { if let inputURL { try? FileManager.default.removeItem(at: inputURL) } }
        let stdin: FileHandle
        if let inputURL, let input {
            guard FileManager.default.createFile(atPath: inputURL.path, contents: input,
                                                  attributes: [.posixPermissions: 0o600]) else {
                throw Refusal.state(.unavailable)
            }
            stdin = try FileHandle(forReadingFrom: inputURL)
        } else {
            stdin = .nullDevice
        }
        defer { if inputURL != nil { try? stdin.close() } }
        process.standardInput = stdin
        process.standardOutput = handle
        process.standardError = FileHandle.nullDevice
        var environment = ProcessInfo.processInfo.environment
        for key in ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_NAMESPACE",
                    "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG_PARAMETERS",
                    "GIT_CONFIG_COUNT", "GIT_ASKPASS", "SSH_ASKPASS"] { environment.removeValue(forKey: key) }
        environment["GIT_NO_REPLACE_OBJECTS"] = "1"
        environment["GIT_NO_LAZY_FETCH"] = "1"
        environment["GIT_GRAFT_FILE"] = "/dev/null"
        environment["GIT_TERMINAL_PROMPT"] = "0"
        environment["GCM_INTERACTIVE"] = "never"
        process.environment = environment
        process.terminationHandler = { _ in finished.signal() }
        try process.run()
        guard finished.wait(timeout: .now() + timeout) == .success else {
            if process.isRunning { process.terminate() }
            // Never present a timed-out mutation as successful.
            throw Refusal.state(.unavailable)
        }
        return GitResult(code: process.terminationStatus, output: try Data(contentsOf: output))
    }
}
