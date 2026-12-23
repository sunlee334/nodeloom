---- MODULE ReelConsent ----
(*
  Source read at c7aa5520bc940185943239193f177ffa1f55746d plus local changes.
  src/reels/ReelsStudio.tsx:46-92 work, request.current, busy and cleanup,
  115-120 show, 156-189 updateRun and approve, 257-295 review, 315-325
  reuse, 395-453 paid approval, 457-501 inert and footer.
  src/reels/api.ts:15-38,40-41,52-54 request, catalog, review and approve.

  One mounted dialog after initial load. A valid draft can change between
  reviews. n numbers attempts. A successful review returns that attempt's
  fresh immutable ID, even for changed inputs at the same price. Paid and
  Unavailable identify its engine and availability. Other tabs that cannot
  approve or review are collapsed into navigation back to editing.
  checked records the last explicit checkbox selection independently of
  the UI's acknowledged state. clicks records valid button approvals. posts
  records the actual IDs sent to /approve, even if a response is lost.

  One JS event loop. work owns one AbortController until finally or unmount.
  React flushes discrete events before the next user event. A continuation
  runs through its next await or finally. Busy hides buttons and makes the
  panels inert. Repeat probes the work guard with a second click before
  the response. Further identical clicks have the same effect.
  Close can interrupt every wait. Aborting never retracts an issued POST.
  Late callbacks cannot reuse unmounted state. A failed approval can read
  the catalog but cannot retry. FailAt enables any matching rejection,
  including response loss. For progress assume eventual fetch settlement
  and continuation scheduling, no fairness on user choices or faults.
  This is the browser side only. No timers, delivery order inside HTTP,
  server retries, crashes, durable writes, credentials or charges.
*)
EXTENDS Naturals, Sequences

CONSTANTS Attempts, Paid, Unavailable, FailAt
VARIABLES n, view, acknowledged, pc, controller, closed, checked, clicks, posts, repeated

ui == <<n, view, acknowledged>>
effect == <<pc, controller>>
history == <<checked, clicks, posts, repeated>>
vars == <<ui, effect, closed, history>>
Ids == 1..Attempts
Idle == ~closed /\ ~controller
Reviewing == Idle /\ view = "review"
Available == n \notin Unavailable
Billable == n \in Paid

Init ==
  /\ n = 0 /\ view = "draft" /\ acknowledged = 0
  /\ pc = "idle" /\ controller = FALSE /\ closed = FALSE
  /\ checked = 0 /\ clicks = <<>> /\ posts = <<>> /\ repeated = FALSE

Edit ==
  /\ Idle /\ view \in {"review", "runs"}
  /\ view' = "draft" /\ acknowledged' = 0
  /\ UNCHANGED <<n, effect, closed, history>>

Review ==
  /\ Idle /\ view \in {"draft", "declined"} /\ n < Attempts
  /\ n' = n + 1 /\ pc' = "review" /\ controller' = TRUE
  /\ UNCHANGED <<view, acknowledged, closed, history>>

Release == pc' = "idle" /\ controller' = FALSE

ShowPlan ==
  /\ ~closed /\ pc = "review"
  /\ view' = "review" /\ acknowledged' = 0
  /\ Release /\ UNCHANGED <<n, closed, history>>

ReviewError ==
  /\ ~closed /\ pc = "review" /\ "review" \in FailAt
  /\ view' = "declined" /\ Release
  /\ UNCHANGED <<n, acknowledged, closed, history>>

Toggle(yes) ==
  /\ Reviewing /\ Available /\ Billable
  /\ acknowledged' = IF yes THEN n ELSE 0
  /\ checked' = IF yes THEN n ELSE 0
  /\ UNCHANGED <<n, view, effect, closed, clicks, posts, repeated>>

Approve ==
  /\ Reviewing /\ Available /\ (~Billable \/ acknowledged = n)
  /\ pc' = "approve" /\ controller' = TRUE
  /\ posts' = Append(posts, n)
  /\ clicks' = IF Available /\ (~Billable \/ checked = n) THEN Append(clicks, n) ELSE clicks
  /\ UNCHANGED <<ui, closed, checked, repeated>>

Repeat ==
  /\ ~closed /\ pc = "approve" /\ ~repeated
  /\ repeated' = TRUE
  /\ posts' = IF controller THEN posts ELSE Append(posts, n)
  /\ UNCHANGED <<ui, effect, closed, checked, clicks>>

ApprovalError ==
  /\ ~closed /\ pc = "approve" /\ "approve" \in FailAt
  /\ view' = "runs" /\ pc' = "lookup"
  /\ UNCHANGED <<n, acknowledged, controller, closed, history>>

Finish ==
  /\ ~closed /\ pc \in {"approve", "lookup"}
  /\ view' = "runs" /\ Release
  /\ UNCHANGED <<n, acknowledged, closed, history>>

Close ==
  /\ ~closed /\ closed' = TRUE /\ controller' = FALSE
  /\ UNCHANGED <<ui, pc, history>>

Late ==
  /\ closed /\ pc # "idle"
  /\ pc' = "idle"
  /\ UNCHANGED <<ui, controller, closed, history>>

Done == closed /\ pc = "idle" /\ UNCHANGED vars

Next == \/ Edit \/ Review \/ ShowPlan \/ ReviewError
        \/ \E yes \in BOOLEAN : Toggle(yes)
        \/ Approve \/ Repeat \/ ApprovalError \/ Finish \/ Close \/ Late \/ Done

Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(ShowPlan) /\ WF_vars(Finish) /\ WF_vars(Late)

TypeOK ==
  /\ n \in 0..Attempts /\ view \in {"draft", "review", "runs", "declined"}
  /\ acknowledged \in 0..n /\ checked \in 0..n
  /\ pc \in {"idle", "review", "approve", "lookup"}
  /\ controller \in BOOLEAN /\ closed \in BOOLEAN /\ repeated \in BOOLEAN
  /\ posts \in Seq(Ids) /\ clicks \in Seq(Ids)
Owned == controller = (~closed /\ pc # "idle")
Approved == posts = clicks
Once == \A i, j \in DOMAIN posts : i # j => posts[i] # posts[j]
Settled == pc # "idle" ~> (pc = "idle" /\ ~controller)

FreshReview == posts = <<>> /\ Reviewing /\ Billable /\ checked > 0 /\ checked # n /\ acknowledged = 0
LocalSent == ~Billable /\ pc = "approve"
Duplicate == repeated /\ pc = "approve"
Rejected == Idle /\ view = "declined"
Recovering == pc = "lookup"
Aborted == closed /\ pc = "approve" /\ ~controller
====
