import Foundation

/// A single budget for actual git launches, not just repository tasks. Blocking Process/pipe I/O
/// runs on Foundation workers, never on the main actor or the cooperative Swift executor.
actor GitProcessPool {
    static let shared = GitProcessPool()
    private init() {}
    private static let queue: OperationQueue = {
        let q = OperationQueue()
        q.name = "GitBoard.GitProcessPool"
        q.qualityOfService = .userInitiated
        q.maxConcurrentOperationCount = 5
        return q
    }()

    func run<T: Sendable>(_ work: @escaping @Sendable () -> T) async -> T {
        await withCheckedContinuation { continuation in
            Self.queue.addOperation { continuation.resume(returning: work()) }
        }
    }

    // The removal service's public proof-and-remove API is synchronous. Share the same budget
    // without converting its indivisible safety checks into independently scheduled async steps.
    static func runSync<T>(_ work: @escaping () throws -> T) throws -> T {
        let op = ResultOperation(work)
        queue.addOperation(op)
        op.waitUntilFinished()
        return try op.value.get()
    }

    private final class ResultOperation<T>: Operation, @unchecked Sendable {
        let work: () throws -> T
        private(set) var value: Result<T, Error>!
        init(_ work: @escaping () throws -> T) { self.work = work }
        override func main() { value = Result { try work() } }
    }
}
