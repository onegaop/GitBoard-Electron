import Foundation

@main
struct WorktreeRemovalCLI {
    static func main() throws {
        let args = CommandLine.arguments
        guard args.count == 4, ["remove", "remove-missing"].contains(args[1]),
              args[2].hasPrefix("/"), args[3].hasPrefix("/") else { exit(64) }
        let stale = args[1] == "remove-missing"
        let state = stale
            ? WorktreeRemovalService.removeStaleRecord(repo: args[2], worktree: args[3])
            : WorktreeRemovalService.remove(repo: args[2], worktree: args[3])
        let ok = state == (stale ? .staleRecordEligible : .eligible)
        let message = ok ? (stale ? "已删除失联工作树登记，分支保留" : "已删除工作树，分支保留") : state.label
        let output = try JSONSerialization.data(withJSONObject: ["ok": ok, "message": message])
        FileHandle.standardOutput.write(output)
    }
}
