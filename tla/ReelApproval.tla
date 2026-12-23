---- MODULE ReelApproval ----
(*
  Source read at c7aa5520bc940185943239193f177ffa1f55746d plus local changes.
  shared/reels.ts:29-42 ReelPlan and ReelRun.
  server/reels/routes.ts:43-56,90-173 sessionPlans, rendering, polling,
    /plans, /approve and /refresh handlers in installReels.
  server/reels/store.ts:13-24,43-85 reelStore startup, stage, reserve,
    run, update, publish; server/storage/transaction.ts:3-13 atomic.
  server/reels/engines.ts:89-141 submit and poll are the service boundary.

  One reviewed immutable ID, valid source files, configured engine, no other
  rendering jobs. Calls and Checks index independently deliverable HTTP
  packets for this ID. Repeated deliveries include retries and copies.
  The client can disconnect or time out without withdrawing those packets.
  Omitted deliveries have no observable effect. No client UI or clock.
  A single JS server owns this data directory. Reserve includes the checks,
  synchronous temporary directory creation and INSERT OR IGNORE before
  the first await. SQLite serializes writes to the run primary key. A
  BEGIN IMMEDIATE transaction commits the new media row and conditional
  pending-to-done update together. A failed transaction publishes neither.
  A crash after rename but before commit may leave an unindexed file.
  We check visible media rows, not orphan cleanup or durability on power loss.
  Assume unique IDs, no concurrent writers, durable committed rows and
  working disk for reservations and single-row updates.

  The cut phase includes provider preparation up to the generation POST.
  sends counts local generation POST attempts. It cannot measure charges. One
  remote request may arrive after a timeout or crash. The external provider
  may lose the request or the receipt. Its processing, duplicate effects
  within that service, and upload details are outside this model.
  rendering tracks the submission owner. polling tracks the refresh owner.
  A busy local resource during submission makes a refresh a no-op for this
  run. poll failures include transient I/O. Terminal errors include expiry.
  Each refresh can report pending, success or an enabled failure. Pending
  needs another explicit refresh. No fairness on that user choice. Assume
  existing handlers eventually settle, including cleanup, and restart is
  weakly fair. No fairness for loss, crash or disconnect.
*)
EXTENDS Naturals, FiniteSets
CONSTANTS Calls, Checks, Crashes, FailAt

VARIABLES online, crashes, closed, reviewed, rendering, polling, apc, ppc,
          row, receipt, media, authorized, sends, accepted, wire

Approvals == 1..Calls
Refreshes == 1..Checks
Approving == {"cut", "wait", "cleanup"}
Checking == {"poll", "normalize", "renamed", "cleanup", "error"}
Owners == {i \in Approvals : apc[i] \in Approving}
Readers == {j \in Refreshes : ppc[j] \in Checking}
Renamed == \E j \in Refreshes : ppc[j] = "renamed"
CanRun == online /\ ~Renamed
host == <<online, crashes, closed>>
local == <<reviewed, rendering, apc>>
pollers == <<polling, ppc>>
store == <<row, receipt, media>>
remote == <<sends, accepted, wire>>
vars == <<host, local, pollers, store, authorized, remote>>

Init ==
  /\ online = TRUE /\ crashes = 0 /\ closed = FALSE
  /\ reviewed = TRUE /\ rendering = FALSE /\ polling = FALSE
  /\ apc = [i \in Approvals |-> "sent"]
  /\ ppc = [j \in Refreshes |-> "sent"]
  /\ row = "none" /\ receipt = FALSE /\ media = 0
  /\ authorized = FALSE /\ sends = 0 /\ accepted = FALSE /\ wire = "empty"

\* routes.ts:99-117. 'valid' is true only for an explicit approved:true.
Approve(i, valid) ==
  /\ CanRun /\ apc[i] = "sent"
  /\ IF ~valid \/ row # "none" \/ ~reviewed \/ rendering
     THEN /\ apc' = [apc EXCEPT ![i] = IF valid /\ row # "none" THEN "cached" ELSE "rejected"]
          /\ UNCHANGED <<reviewed, rendering, row, authorized>>
     ELSE /\ row' = "submitting" /\ authorized' = (valid /\ reviewed)
          /\ reviewed' = FALSE /\ rendering' = TRUE
          /\ apc' = [apc EXCEPT ![i] = "cut"]
  /\ UNCHANGED <<host, pollers, receipt, media, remote>>

EndApproval(i, result) ==
  /\ apc' = [apc EXCEPT ![i] = "cleanup"]
  /\ row' = result
  /\ receipt' = (result = "pending")
  /\ UNCHANGED <<host, reviewed, rendering, pollers, media, authorized, remote>>

CutFailed(i) ==
  /\ CanRun /\ apc[i] = "cut" /\ "cut" \in FailAt
  /\ EndApproval(i, "failed")

Dispatch(i) ==
  /\ CanRun /\ apc[i] = "cut"
  /\ sends' = sends + 1 /\ wire' = "request"
  /\ apc' = [apc EXCEPT ![i] = "wait"]
  /\ UNCHANGED <<host, reviewed, rendering, pollers, store, authorized, accepted>>

Deliver ==
  /\ wire = "request" /\ wire' = "reply" /\ accepted' = TRUE
  /\ UNCHANGED <<host, local, pollers, store, authorized, sends>>

Lose ==
  /\ "network" \in FailAt /\ ~receipt /\ wire \in {"request","reply"} /\ wire' = "lost"
  /\ UNCHANGED <<host, local, pollers, store, authorized, sends, accepted>>

Acknowledge(i) ==
  /\ CanRun /\ apc[i] = "wait" /\ wire = "reply"
  /\ EndApproval(i, "pending")

Timeout(i) ==
  /\ CanRun /\ apc[i] = "wait" /\ "network" \in FailAt
  /\ EndApproval(i, "uncertain")

Release(i) ==
  /\ CanRun /\ apc[i] = "cleanup"
  /\ apc' = [apc EXCEPT ![i] = IF closed THEN "lost" ELSE "returned"]
  /\ rendering' = FALSE
  /\ UNCHANGED <<host, reviewed, pollers, store, authorized, remote>>

\* One polling flag per run, set before the first await.
Refresh(j) ==
  /\ CanRun /\ ppc[j] = "sent"
  /\ IF row # "pending" \/ ~receipt \/ polling \/ rendering
     THEN /\ ppc' = [ppc EXCEPT ![j] = IF polling /\ row = "pending" THEN "overlap" ELSE "skipped"]
          /\ UNCHANGED polling
     ELSE /\ ppc' = [ppc EXCEPT ![j] = "poll"] /\ polling' = TRUE
  /\ UNCHANGED <<host, local, store, authorized, remote>>

ChangePoll(j, pc) ==
  /\ ppc' = [ppc EXCEPT ![j] = pc]
  /\ UNCHANGED <<host, local, polling, store, authorized, remote>>

StillPending(j) ==
  /\ CanRun /\ ppc[j] = "poll"
  /\ ChangePoll(j, "cleanup")

Transient(j) ==
  /\ CanRun /\ ppc[j] \in {"poll","normalize"} /\ "poll" \in FailAt
  /\ ChangePoll(j, "error")

RemoteFailed(j) ==
  /\ CanRun /\ ppc[j] = "poll" /\ "engine" \in FailAt
  /\ row' = "failed" /\ ppc' = [ppc EXCEPT ![j] = "cleanup"]
  /\ UNCHANGED <<host, local, polling, receipt, media, authorized, remote>>

Download(j) ==
  /\ CanRun /\ ppc[j] = "poll"
  /\ ChangePoll(j, "normalize")

\* A crash can interrupt synchronous rename+SQL. Other server callbacks cannot.
Rename(j) ==
  /\ CanRun /\ ppc[j] = "normalize"
  /\ ChangePoll(j, "renamed")

Publish(j) ==
  /\ online /\ ppc[j] = "renamed" /\ row = "pending"
  /\ row' = "done" /\ media' = media + 1
  /\ ppc' = [ppc EXCEPT ![j] = "cleanup"]
  /\ UNCHANGED <<host, local, polling, receipt, authorized, remote>>

Rollback(j) ==
  /\ online /\ ppc[j] = "renamed" /\ "poll" \in FailAt
  /\ ChangePoll(j, "error")

Finish(j) ==
  /\ CanRun /\ ppc[j] \in {"cleanup", "error"}
  /\ ppc' = [ppc EXCEPT ![j] = IF closed THEN "lost" ELSE IF @ = "error" THEN "retry" ELSE "returned"]
  /\ polling' = FALSE
  /\ UNCHANGED <<host, local, store, authorized, remote>>

Disconnect ==
  /\ ~closed /\ "close" \in FailAt /\ closed' = TRUE
  /\ UNCHANGED <<online, crashes, local, pollers, store, authorized, remote>>

Crash ==
  /\ online /\ crashes < Crashes
  /\ crashes' = crashes + 1 /\ online' = FALSE
  /\ reviewed' = FALSE /\ rendering' = FALSE /\ polling' = FALSE
  /\ apc' = [i \in Approvals |-> IF i \in Owners THEN "lost" ELSE apc[i]]
  /\ ppc' = [j \in Refreshes |-> IF ppc[j] = "renamed" THEN "orphan"
                                  ELSE IF j \in Readers THEN "lost" ELSE ppc[j]]
  /\ UNCHANGED <<closed, store, authorized, remote>>

Restart ==
  /\ ~online /\ online' = TRUE
  /\ row' = IF row = "submitting" THEN "uncertain" ELSE row
  /\ UNCHANGED <<crashes, closed, local, pollers, receipt, media, authorized, remote>>

Finished ==
  /\ online /\ Owners = {} /\ Readers = {}
  /\ (\A i \in Approvals : apc[i] # "sent")
  /\ (\A j \in Refreshes : ppc[j] # "sent")
  /\ UNCHANGED vars

Next ==
  \/ \E i \in Approvals, valid \in BOOLEAN : Approve(i, valid)
  \/ \E i \in Approvals : Dispatch(i) \/ CutFailed(i) \/ Acknowledge(i) \/ Timeout(i) \/ Release(i)
  \/ \E j \in Refreshes : Refresh(j) \/ StillPending(j) \/ Transient(j) \/ RemoteFailed(j)
                           \/ Download(j) \/ Rename(j) \/ Publish(j) \/ Rollback(j) \/ Finish(j)
  \/ Deliver \/ Lose \/ Disconnect \/ Crash \/ Restart \/ Finished

Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(Restart) /\ WF_vars(Deliver)
  /\ \A i \in Approvals :
       /\ WF_vars(\E valid \in BOOLEAN : Approve(i, valid))
       /\ WF_vars(Dispatch(i) \/ CutFailed(i))
       /\ WF_vars(Acknowledge(i) \/ Timeout(i))
       /\ WF_vars(Release(i))
  /\ \A j \in Refreshes :
       /\ WF_vars(Refresh(j))
       /\ WF_vars(StillPending(j) \/ Transient(j) \/ RemoteFailed(j) \/ Download(j))
       /\ WF_vars(Rename(j))
       /\ WF_vars(Publish(j) \/ Rollback(j))
       /\ WF_vars(Finish(j))

TypeOK ==
  /\ online \in BOOLEAN /\ crashes \in 0..Crashes /\ closed \in BOOLEAN
  /\ reviewed \in BOOLEAN /\ rendering \in BOOLEAN /\ polling \in BOOLEAN
  /\ apc \in [Approvals -> Approving \cup {"sent","cached","rejected","returned","lost"}]
  /\ ppc \in [Refreshes -> Checking \cup {"sent","skipped","overlap","returned","lost","orphan","retry"}]
  /\ row \in {"none","submitting","uncertain","pending","done","failed"}
  /\ receipt \in BOOLEAN /\ media \in 0..Checks
  /\ authorized \in BOOLEAN /\ sends \in 0..Calls /\ accepted \in BOOLEAN
  /\ wire \in {"empty","request","reply","lost"}
Approved == row # "none" => authorized
SubmitOnce == sends <= 1 /\ (sends > 0 => row # "none")
HasReceipt == /\ row \in {"pending","done"} => receipt
              /\ receipt => (accepted /\ sends = 1 /\ row \in {"pending","done","failed"})
Exclusive == /\ rendering = (Owners # {}) /\ Cardinality(Owners) <= 1
             /\ polling = (Readers # {}) /\ Cardinality(Readers) <= 1
             /\ ~(rendering /\ polling)
OneResult == /\ media <= 1 /\ (row = "done") = (media = 1)
             /\ media > 0 => accepted /\ receipt
Settled == <>[](online /\ ~rendering /\ ~polling /\ row # "submitting"
            /\ (\A i \in Approvals : apc[i] # "sent") /\ (\A j \in Refreshes : ppc[j] # "sent"))
Quarantined == [](row = "uncertain" => [](row = "uncertain"))

Duplicate == (\E i \in Approvals : apc[i] = "cached") /\ row = "submitting"
CutError == row = "failed" /\ sends = 0
MissingReceipt == online /\ row = "uncertain" /\ accepted /\ wire = "lost"
Restarted == online /\ crashes > 0 /\ row = "uncertain" /\ sends = 1
Overlap == polling /\ (\E j \in Refreshes : ppc[j] = "overlap")
RetrySucceeded == row = "done" /\ (\E j \in Refreshes : ppc[j] = "retry")
Unindexed == online /\ row = "pending" /\ (\E j \in Refreshes : ppc[j] = "orphan")
FinishedAfterClose == closed /\ media = 1 /\ (\E i \in Approvals : apc[i] = "lost")
====
