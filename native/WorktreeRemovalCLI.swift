import Foundation

@main
struct WorktreeRemovalCLI {
    static func main() throws {
        let args = CommandLine.arguments
        guard (4...5).contains(args.count), ["inspect", "inspect-missing", "remove", "remove-missing"].contains(args[1]),
              args[2].hasPrefix("/"), args[3].hasPrefix("/") else { exit(64) }
        let stale = args[1].hasSuffix("-missing")
        let inspecting = args[1].hasPrefix("inspect")
        guard args.count == (inspecting ? 4 : 5) else { exit(64) }
        let state: WorktreeRemovalService.State
        let plan: WorktreeRemovalService.RemovalPlan?
        if inspecting {
            (state, plan) = WorktreeRemovalService.inspect(repo: args[2], worktree: args[3], staleOnly: stale)
        } else {
            state = WorktreeRemovalService.remove(repo: args[2], worktree: args[3], staleOnly: stale, token: args[4])
            plan = nil
        }
        let ok = state == (stale ? .staleRecordEligible : .eligible)
        let message = ok && !inspecting ? (stale ? "已删除失联工作树登记，分支保留" : "已删除工作树，已提交内容保留") : state.label
        var payload: [String: Any] = ["ok": ok, "message": message, "planChanged": state == .planChanged]
        if let plan {
            payload["plan"] = ["token": plan.token, "items": plan.items.map { ["path": $0.path, "kind": $0.kind] }, "preservesDetachedHistory": plan.preservesDetachedHistory] as [String: Any]
        }
        if case let .dirty(tracked, untracked, ignored, paths) = state {
            payload["dirty"] = ["tracked": tracked, "untracked": untracked, "ignored": ignored, "paths": paths] as [String: Any]
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: payload))
    }
}
