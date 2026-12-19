---- MODULE QueueChoice ----
(*
   Source read at bbb0971b849869d7acc1f48441c8b1b89e333927 plus local changes
   src/canvas/blocks/Compare.tsx:22-34,193-203,234-243 Compare, pick, resume
   src/canvas/blocks/Blocks.tsx:429-456,479-490 Results, Action, selected
   src/canvas/blocks/context.ts:23,35-45 resume, useImageChoice, draft
   src/runs/useQueue.ts:51-105,150-171,190-194 refresh, action, active, choice, resume
   src/app/App.tsx:1061-1069 choosing dock
   server/runtime/routes.ts:60-76 POST cancel/choose, step.candidates, step.output
   server/storage/runs.ts:137-178,203-218 restore, save, cancel, run_steps
   server/storage/transaction.ts:3-13 atomic
   server/runtime/scheduler.ts:152-181 restart at pending steps, cancel

   One user and one active run. At entry the tab displays the choosing steps
   in plan order. There are zero, one or two waiting branches, two images per
   node and one explicit click on Continue. The first step is node 1. Node 2
   has the same candidate IDs (Shared=1) or two distinct ones (Shared=0).
   Clicked node and candidate record intent, independent of the POST target.
   No edits, second user, explicit retry or new run. A user can also stop the
   run before delivery. A choose that arrives after cancellation is stale.
   The client sends once. There is no choose timeout or automatic retry.
   The protocol ends at the committed node choice and a possibly delayed
   refresh. HTTP acknowledgement, downstream jobs and billing are outside it.
   One request payload may be repeated once or lost. One server crash can
   occur before or after a server turn. No other writers or pending requests.
   Read, check and save in one synchronous Node.js handler cannot interleave.
   BEGIN IMMEDIATE protects step, execution and event rows until commit on the
   single SQLite writer. A crash during the transaction leaves either the
   previous or committed state. Restore reads the durable chosen values.
   No wall clock. Delivery of remaining messages, restart and refresh are
   weakly fair. No fairness on user actions, repetition, loss or crash.
*)
EXTENDS Naturals
CONSTANTS Branches, Shared, Faults
Nodes == 1..Branches
Images == 1..4
Candidates(n) == IF Shared = 1 \/ n = 1 THEN 1..2 ELSE 3..4

VARIABLES ui, clicked, asset, visible, target, requests, copied, lost,
          server, choices, commits, cancelled
browser == <<ui, clicked, asset, visible>>
wire == <<target, requests, copied, lost>>
store == <<server, choices, commits, cancelled>>
vars == <<browser, wire, store>>
Pending == IF cancelled THEN {} ELSE {n \in Nodes : choices[n] = 0}

Init ==
  /\ ui = "ready" /\ clicked = 0 /\ asset = 0 /\ visible = Nodes
  /\ target = 0 /\ requests = 0 /\ copied = FALSE /\ lost = FALSE
  /\ cancelled = FALSE
  /\ server = "up" /\ choices = [n \in Nodes |-> 0] /\ commits = 0

Pick(n, a) ==
  /\ ui = "ready" /\ n \in visible /\ a \in Candidates(n)
  /\ clicked' = n /\ asset' = a /\ ui' = "preview"
  /\ UNCHANGED <<visible, wire, store>>

Continue ==
  /\ ui = "preview" /\ clicked \in visible
  /\ target' = clicked
  /\ requests' = 1 /\ ui' = "submitted"
  /\ UNCHANGED <<clicked, asset, visible, copied, lost, store>>

Cancel ==
  /\ "cancel" \in Faults /\ requests > 0 /\ server # "down"
  /\ commits = 0 /\ ~cancelled /\ cancelled' = TRUE
  /\ UNCHANGED <<browser, wire, server, choices, commits>>

CanCommit == ~cancelled /\ asset \in Candidates(target) /\ choices[target] = 0
Deliver ==
  /\ requests > 0 /\ server # "down"
  /\ requests' = requests - 1
  /\ IF CanCommit
     THEN /\ choices' = [choices EXCEPT ![target] = asset]
          /\ commits' = commits + 1
     ELSE UNCHANGED <<choices, commits>>
  /\ UNCHANGED <<browser, target, copied, lost, server, cancelled>>

Duplicate ==
  /\ requests > 0 /\ "duplicate" \in Faults /\ ~copied
  /\ requests' = requests + 1 /\ copied' = TRUE
  /\ UNCHANGED <<browser, target, lost, store>>

Lose ==
  /\ requests > 0 /\ "loss" \in Faults /\ ~lost
  /\ requests' = requests - 1 /\ lost' = TRUE
  /\ UNCHANGED <<browser, target, copied, store>>

Crash ==
  /\ server = "up" /\ "crash" \in Faults /\ server' = "down"
  /\ UNCHANGED <<browser, wire, choices, commits, cancelled>>

Restart ==
  /\ server = "down" /\ server' = "restored"
  /\ UNCHANGED <<browser, wire, choices, commits, cancelled>>

Refresh ==
  /\ server # "down" /\ visible # Pending
  /\ visible' = Pending
  /\ UNCHANGED <<ui, clicked, asset, wire, store>>

Idle == /\ requests = 0 /\ server # "down" /\ visible = Pending /\ UNCHANGED vars

Next == \/ \E n \in Nodes, a \in Images : Pick(n, a)
        \/ Continue \/ Cancel \/ Deliver \/ Duplicate \/ Lose \/ Crash \/ Restart \/ Refresh \/ Idle
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Deliver) /\ WF_vars(Restart) /\ WF_vars(Refresh)

TypeOK ==
  /\ ui \in {"ready","preview","submitted"} /\ visible \subseteq Nodes
  /\ clicked \in 0..Branches /\ target \in 0..Branches /\ asset \in 0..4
  /\ requests \in 0..2 /\ copied \in BOOLEAN /\ lost \in BOOLEAN
  /\ server \in {"up","down","restored"} /\ commits \in 0..2
  /\ choices \in [Nodes -> 0..4] /\ cancelled \in BOOLEAN
Eligible == \A n \in Nodes : choices[n] # 0 => choices[n] \in Candidates(n)
Once == commits <= 1
StaleBlocked == cancelled => commits = 0
Honored == ui = "submitted" /\ requests = 0 /\ ~lost /\ ~cancelled => commits = 1
OnlyClickedBranch == \A n \in Nodes : choices[n] # 0 => n = clicked /\ choices[n] = asset
FeedUpdates == (visible # Pending) ~> (visible = Pending)
PreviewSecond == ui = "preview" /\ clicked = 2
DelayedFeed == visible # Pending
Rejected == cancelled /\ ui = "submitted" /\ requests = 0 /\ commits = 0 /\ ~lost
====
