---- MODULE RuntimeQueue ----
(*
   Source read at a4ce2b476964926f773bad827c32ba7b156fae83 plus local changes.
   server/runtime/scheduler.ts:14-197, scheduler, pump, execute, pending
   recovery, cancel, queue and workers. server/runtime/routes.ts:26-33,60-63,
   78-94, installRuntime, retryToken and confirmation handling.
   server/storage/runs.ts:35-72,95-111,134-300, create, restore, save,
   changeFor, advance, reserve, retry, cancel and prior. Shared executions,
   run_steps, attempts and jobs rows. shared/runtime.ts:75-94, applyChange.
   server/storage/transaction.ts:3-13, atomic. server/storage/history.ts:91-112,
   previous and reserve. server/app.ts:262-333, dispatch and jobs.reply.
   shared/graph/engine.ts:334-340,453-560, prepare, interruptible and run.

   Assume stored plans decode to the approved inputs. Start after durable approval. Each run has one step with one provider
   request and one dependent step. The latter tracks eligibility through
   failure, retry and cancellation. It has a cached sample. After parent
   success the scheduler must invalidate that sample even across restarts.
   The dependent step's own work ends at admission. This excludes manual
   image selection, graph edits, batch positions and request planning.
   Each key owns a worker while pc is active. Other eligible keys can run in
   any order. Slots is fixed at the editing or background limit in each run.

   A single Node event loop owns the SQLite writer. BEGIN IMMEDIATE covers
   the run and all child updates in retry and cancel. Other handlers cannot
   interleave the guard and write. No I/O error or concurrent DB writer.
   A process crash can occur between any two transactions, including before
   dispatch and after persisting a reply. Committed rows survive. Restart
   combines independent per-key recovery writes. They commute, repeat to
   the same result, and finish before handlers can run. No power failure.

   SaveFiles represents the final asset row before the jobs.reply update.
   Fewer files leave a pending job. For a full set, prior reconstructs the
   reply on restart. The model assumes the row count matches the files.
   It does not check file publication, content, or asset metadata.

   Only sends by this server count. Provider execution and billing are
   opaque. The inbox holds possible replies by send number. Any reply can
   arrive late, twice or after timeout. Older sockets cannot settle a newer
   promise. Loss and timeout affect no provider state. Retries use unique
   per-failure tokens represented by successive integers. Earlier retry
   requests can repeat. User choices, faults, duplication and crashes have
   no fairness. Assume eventual server restart, scheduling, delivery of a
   retained reply and expiry of a waiting timer. Bounds on faults and
   confirmations ensure users cannot prevent progress by retrying forever.
*)
EXTENDS Naturals, FiniteSets

CONSTANTS Items, Cloud, Slots, Faults, Retries
Keys == 1..Items
CrashLimit == IF "crash" \in Faults THEN 2 ELSE 0
SendIds == 1..(1 + CrashLimit + Retries)
Tokens == 1..Retries
Failures == {"failed", "uncertain"}
States == {"waiting", "running", "success", "stopped"} \cup Failures
Replies == {"reply", "rebuilt"}
Ledger == {"none", "attempt", "pending", "error", "files"} \cup Replies

VARIABLES stage, child, ledger, round, stopped, up, crashes, pc, stale, inbox, sends, permits, saved, delivered
disk == <<stage, child, ledger, round, stopped>>
process == <<up, crashes, pc, stale>>
audit == <<sends, permits, saved, delivered>>
vars == <<disk, process, inbox, audit>>

Init ==
  /\ stage = [k \in Keys |-> "waiting"]
  /\ child = [k \in Keys |-> "waiting"]
  /\ ledger = [k \in Keys |-> "none"]
  /\ round = [k \in Keys |-> 0]
  /\ stopped = {}
  /\ up = TRUE /\ crashes = 0 /\ stale = {}
  /\ pc = [k \in Keys |-> "idle"]
  /\ inbox = [k \in Keys |-> {}]
  /\ sends = [k \in Keys |-> 0]
  /\ permits = [k \in Keys |-> {}]
  /\ saved = [k \in Keys |-> 0]
  /\ delivered = [k \in Keys |-> 0]

Active == {k \in Keys : pc[k] # "idle"}
Paused == \E k \in Cloud : stage[k] = "uncertain"
Admit(k) ==
  IF k \in Cloud THEN Active \cap Cloud = {} /\ ~Paused
  ELSE Cardinality(Active \ Cloud) < Slots

Claim(k) ==
  /\ up /\ stage[k] = "waiting" /\ Admit(k)
  /\ stage' = [stage EXCEPT ![k] = "running"]
  /\ pc' = [pc EXCEPT ![k] = IF ledger[k] \in Replies THEN "complete" ELSE "prepare"]
  /\ UNCHANGED <<child, ledger, round, stopped, up, crashes, stale, inbox, audit>>

\* store.reserve commits the attempt before history.reserve commits the job.
Attempt(k) ==
  /\ pc[k] = "prepare"
  /\ ledger' = [ledger EXCEPT ![k] = "attempt"]
  /\ pc' = [pc EXCEPT ![k] = "reserve"]
  /\ UNCHANGED <<stage, child, round, stopped, up, crashes, stale, inbox, audit>>

Reserve(k) ==
  /\ pc[k] = "reserve"
  /\ ledger' = [ledger EXCEPT ![k] = "pending"]
  /\ pc' = [pc EXCEPT ![k] = "dispatch"]
  /\ UNCHANGED <<stage, child, round, stopped, up, crashes, stale, inbox, audit>>

Dispatch(k) ==
  /\ pc[k] = "dispatch"
  /\ sends' = [sends EXCEPT ![k] = @ + 1]
  /\ inbox' = [inbox EXCEPT ![k] = @ \cup {sends[k] + 1}]
  /\ pc' = [pc EXCEPT ![k] = "sent"]
  /\ UNCHANGED <<disk, up, crashes, stale, permits, saved, delivered>>

OnReply(k, n) ==
  /\ n \in inbox[k]
  /\ IF pc[k] = "sent" /\ n = sends[k]
     THEN /\ pc' = [pc EXCEPT ![k] = "saving"]
          /\ delivered' = [delivered EXCEPT ![k] = n]
     ELSE UNCHANGED <<pc, delivered>>
  /\ UNCHANGED <<disk, up, crashes, stale, sends, permits, saved>>

Deliver(k, n) ==
  /\ OnReply(k, n)
  /\ inbox' = [inbox EXCEPT ![k] = @ \ {n}]

Duplicate(k, n) ==
  /\ "copy" \in Faults /\ OnReply(k, n)
  /\ UNCHANGED inbox

Drop(k, n) ==
  /\ "loss" \in Faults /\ n \in inbox[k]
  /\ inbox' = [inbox EXCEPT ![k] = @ \ {n}]
  /\ UNCHANGED <<disk, process, audit>>

Reject(k, result) ==
  /\ ledger' = [ledger EXCEPT ![k] = "error"]
  /\ pc' = [pc EXCEPT ![k] = result]
  /\ UNCHANGED <<stage, child, round, stopped, up, crashes, stale, inbox, audit>>

Timeout(k) ==
  /\ "loss" \in Faults /\ pc[k] = "sent"
  /\ Reject(k, IF k \in Cloud THEN "uncertain" ELSE "failed")

Fail(k) ==
  /\ "error" \in Faults /\ pc[k] \in {"sent", "saving"}
  /\ Reject(k, "failed")

Limit(k) ==
  /\ "error" \in Faults /\ k \in Cloud /\ pc[k] = "sent"
  /\ Reject(k, "uncertain")

SaveFiles(k) ==
  /\ pc[k] = "saving"
  /\ ledger' = [ledger EXCEPT ![k] = "files"]
  /\ saved' = [saved EXCEPT ![k] = delivered[k]]
  /\ pc' = [pc EXCEPT ![k] = "files"]
  /\ UNCHANGED <<stage, child, round, stopped, up, crashes, stale, inbox, sends, permits, delivered>>

SaveReply(k) ==
  /\ pc[k] \in {"saving", "files"}
  /\ ledger' = [ledger EXCEPT ![k] = "reply"]
  /\ saved' = [saved EXCEPT ![k] = delivered[k]]
  /\ pc' = [pc EXCEPT ![k] = "complete"]
  /\ UNCHANGED <<stage, child, round, stopped, up, crashes, stale, inbox, sends, permits, delivered>>

\* Cancellation retains a late job reply and suppresses the canvas patch.
Finish(k) ==
  /\ pc[k] \in Failures \cup {"complete"}
  /\ stage' = IF k \in stopped THEN stage
              ELSE [stage EXCEPT ![k] = IF pc[k] = "complete" THEN "success" ELSE pc[k]]
  /\ pc' = [pc EXCEPT ![k] = "idle"]
  /\ stale' = IF stage'[k] = "success" THEN stale \cup {k} ELSE stale
  /\ UNCHANGED <<child, ledger, round, stopped, up, crashes, inbox, audit>>

Advance(k) ==
  /\ up /\ child[k] = "waiting" /\ stage[k] \in {"success", "failed"}
  /\ child' = [child EXCEPT ![k] = IF stage[k] = "success" THEN "success" ELSE "stopped"]
  /\ stale' = stale \ {k}
  /\ UNCHANGED <<stage, ledger, round, stopped, up, crashes, pc, inbox, audit>>

Cancel(k) ==
  /\ up /\ "cancel" \in Faults
  /\ stage[k] \in {"waiting", "running", "uncertain"}
  /\ pc[k] \in {"idle", "sent", "saving"}
  /\ stopped' = stopped \cup {k}
  /\ stage' = [stage EXCEPT ![k] = "stopped"]
  /\ child' = [child EXCEPT ![k] = "stopped"]
  /\ UNCHANGED <<ledger, round, process, inbox, audit>>

Retry(k, token) ==
  /\ up /\ stage[k] \in Failures /\ round[k] < Retries
  \* Old requests can arrive again. Future tokens have not been issued.
  /\ token <= round[k] + 1
  /\ token = round[k] + 1
  /\ permits' = [permits EXCEPT ![k] = @ \cup {token}]
  /\ round' = [round EXCEPT ![k] = @ + 1]
  /\ stage' = [stage EXCEPT ![k] = "waiting"]
  /\ child' = [child EXCEPT ![k] = "waiting"]
  /\ ledger' = [ledger EXCEPT ![k] = "none"]
  /\ UNCHANGED <<stopped, process, inbox, sends, saved, delivered>>

Crash ==
  /\ up /\ crashes < CrashLimit
  /\ crashes' = crashes + 1 /\ up' = FALSE
  /\ pc' = [k \in Keys |-> "idle"] /\ stale' = {}
  /\ UNCHANGED <<disk, inbox, audit>>

Unanswered(k) == ledger[k] \in {"pending", "error"}
Restart ==
  /\ ~up /\ up' = TRUE
  /\ stage' = [k \in Keys |-> IF stage[k] # "running" THEN stage[k]
                ELSE IF k \in Cloud /\ Unanswered(k) THEN "uncertain" ELSE "waiting"]
  /\ ledger' = [k \in Keys |-> IF stage[k] # "running" \/ stage'[k] # "waiting" THEN ledger[k]
                 ELSE IF ledger[k] = "files" THEN "rebuilt"
                 ELSE IF ledger[k] \in Replies THEN ledger[k] ELSE "none"]
  /\ stale' = {k \in Keys : stage[k] = "success" /\ child[k] = "waiting"}
  /\ UNCHANGED <<child, round, stopped, crashes, pc, inbox, audit>>

Settled ==
  /\ up /\ Active = {}
  /\ \A k \in Keys :
      \/ stage[k] = "uncertain"
      \/ stage[k] = "waiting" /\ k \in Cloud /\ Paused
      \/ child[k] \in {"stopped", "success"}
Done == Settled /\ UNCHANGED vars

Next == \/ \E k \in Keys : Claim(k) \/ Attempt(k) \/ Reserve(k) \/ Dispatch(k)
                             \/ Timeout(k) \/ Fail(k) \/ Limit(k) \/ SaveFiles(k) \/ SaveReply(k)
                             \/ Finish(k) \/ Advance(k) \/ Cancel(k)
        \/ \E k \in Keys, t \in Tokens : Retry(k, t)
        \/ \E k \in Keys, n \in SendIds : Deliver(k, n) \/ Duplicate(k, n) \/ Drop(k, n)
        \/ Crash \/ Restart \/ Done

Spec ==
  /\ Init /\ [][Next]_vars
  /\ WF_vars(Restart)
  /\ \A k \in Keys :
      /\ WF_vars(Claim(k)) /\ WF_vars(Attempt(k)) /\ WF_vars(Reserve(k))
      /\ WF_vars(Dispatch(k)) /\ WF_vars(Timeout(k)) /\ WF_vars(SaveReply(k))
      /\ WF_vars(Finish(k)) /\ WF_vars(Advance(k))
      /\ \A n \in SendIds : WF_vars(Deliver(k, n))

TypeOK ==
  /\ stage \in [Keys -> States]
  /\ child \in [Keys -> {"waiting", "success", "stopped"}]
  /\ ledger \in [Keys -> Ledger]
  /\ round \in [Keys -> 0..Retries] /\ stopped \subseteq Keys
  /\ up \in BOOLEAN /\ crashes \in 0..CrashLimit /\ stale \subseteq Keys
  /\ pc \in [Keys -> {"idle", "prepare", "reserve", "dispatch", "sent", "saving", "files", "complete"} \cup Failures]
  /\ \A k \in Keys : inbox[k] \subseteq SendIds /\ permits[k] \subseteq Tokens
  /\ sends \in [Keys -> 0..(1 + CrashLimit + Retries)]
  /\ saved \in [Keys -> 0..(1 + CrashLimit + Retries)]
  /\ delivered \in [Keys -> 0..(1 + CrashLimit + Retries)]

Capacity ==
  /\ Cardinality(Active \cap Cloud) <= 1
  /\ Cardinality(Active \ Cloud) <= Slots
  /\ Paused => Active \cap Cloud = {}
  /\ \A k \in Keys : stage[k] = "running" /\ up => k \in Active
Reserved ==
  \A k \in Keys :
    /\ pc[k] \in {"sent", "saving"} => ledger[k] = "pending"
    /\ stage[k] = "success" => ledger[k] \in Replies
ConfirmedOnly ==
  \A k \in Cloud : sends[k] <= 1 + Cardinality(permits[k])
Cached ==
  \A k \in Keys : saved[k] > 0 => ledger[k] \in {"files"} \cup Replies /\ sends[k] = saved[k]
Cancelled ==
  \A k \in stopped : stage[k] = "stopped" /\ child[k] = "stopped"
Dependencies ==
  \A k \in Keys :
    /\ up /\ child[k] = "waiting" /\ stage[k] = "success" => k \in stale
    /\ child[k] = "success" => stage[k] = "success"
    /\ child[k] = "stopped" => stage[k] \in {"stopped", "failed"}
Progress == <>[]Settled

BusyPool == Cardinality(Active) = 3
Held == Paused /\ (\E k \in Cloud : stage[k] = "waiting")
BeforeJob == ~up /\ ledger[1] = "attempt"
BeforeSend == up /\ stage[1] = "uncertain" /\ sends[1] = 0
AfterSend == up /\ stage[1] = "uncertain" /\ sends[1] = 1
ResumedLocal == sends[1] = 2 /\ stage[1] = "success"
ReusedReply == stage[1] = "waiting" /\ ledger[1] = "reply"
Reconciled == stage[1] = "success" /\ ledger[1] = "rebuilt" /\ sends[1] = 1
ParentCommitted == ~up /\ stage[1] = "success" /\ child[1] = "waiting"
LostReply == pc[1] = "sent" /\ inbox[1] = {}
CopiedReply == pc[1] = "saving" /\ sends[1] \in inbox[1]
LateReply == stage[1] = "stopped" /\ ledger[1] = "reply" /\ pc[1] = "idle"
Retried == round[1] = 2 /\ child[1] = "success"
====
