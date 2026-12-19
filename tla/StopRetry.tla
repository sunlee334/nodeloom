---- MODULE StopRetry ----
(* Source read at a4ce2b476964926f773bad827c32ba7b156fae83 plus local changes.
   src/runs/useQueue.ts:19-20,28-88,135-142,153-192,205-216 submissions,
   syncSubmitting, release, stopRun, stopTargets, cancelSubmitted, refresh, submit, action,
   cancelling, current, busy and stop.

   One JS event loop, one canvas. The choosing run (1) is visible before
   its enqueue response. Stop happens before that response. QueueStop covers
   earlier stops. One transition per callback, including its synchronous
   promise continuations. Ack can settle after a new submission starts.
   owner is the submissions entry. key is the original request.id, or 0
   after consumption. A new local submission stays in preparation through
   the end of the trace. clicks counts attempts outside a pending POST.
   Compete allows another tab's pending run (2) to appear first in the
   feed before or after Stop. visible means run 1 remains pending. target stores the
   toolbar's stopTargets entry until a terminal feed clears it. Only Stop
   clicks while run 1 is pending are counted. Then the toolbar can show 2.
   FailAt lists cancel attempts whose network failure leaves run 1 active.
   A successful cancellation may appear in the feed before or after its
   response. Promise settlements and that feed are weakly fair. Users need
   not retry. At most three attempts, with repeated clicks during any POST.
   Browser only. No timeout, crash, server retries, persistence, cancellation
   by another user, or guarantee of stopping dispatched work. *)
EXTENDS Naturals, Sequences
CONSTANTS FailAt, Compete
VARIABLES owner, key, ack, newer, visible, other, target, outcome, cancelling, clicks, posts
submission == <<owner, key, ack, newer>>
feed == <<visible, other, target>>
cancel == <<outcome, cancelling, clicks, posts>>
vars == <<submission, feed, cancel>>
Latest == IF other THEN 2 ELSE IF visible THEN 1 ELSE 0
Selected == IF owner = "first" /\ key # 0 THEN key ELSE target
Current == IF Selected = 1 /\ visible THEN Selected ELSE Latest
Busy == owner # "free" \/ Current # 0
Release == IF owner = "first" THEN "free" ELSE owner

Init == /\ owner = "first" /\ key = 1 /\ ack = FALSE /\ newer = "none"
        /\ visible = TRUE /\ other = FALSE /\ target = 0
        /\ outcome = "ready" /\ cancelling = FALSE /\ clicks = 0 /\ posts = <<>>

Send == ~cancelling /\ ~(owner = "first" /\ clicks > 0)
StopRun == IF owner = "first" THEN key ELSE Current
Stop == /\ visible /\ outcome \in {"ready", "failed", "posting"} /\ clicks < 3
        /\ clicks' = IF outcome = "posting" THEN clicks ELSE clicks + 1
        /\ posts' = IF Send THEN Append(posts, StopRun) ELSE posts
        /\ target' = IF Send THEN StopRun ELSE target
        /\ key' = 0
        /\ cancelling' = (cancelling \/ Send)
        /\ outcome' = IF Send THEN "posting" ELSE outcome
        /\ UNCHANGED <<owner, ack, newer, visible, other>>

Settle == /\ outcome = "posting"
          /\ outcome' = IF clicks \in FailAt THEN "failed" ELSE "confirmed"
          /\ owner' = Release
          /\ cancelling' = FALSE
          /\ UNCHANGED <<key, ack, newer, feed, clicks, posts>>

OtherFeed == /\ Compete /\ ~other /\ visible
             /\ other' = TRUE
             /\ UNCHANGED <<submission, visible, target, cancel>>

FeedStopped == /\ visible /\ outcome \in {"posting", "confirmed"} /\ clicks \notin FailAt
               /\ visible' = FALSE /\ target' = 0
               /\ UNCHANGED <<submission, other, cancel>>

Ack == /\ ~ack /\ clicks > 0 /\ ack' = TRUE
       /\ owner' = Release
       /\ posts' = IF key # 0 /\ ~cancelling THEN Append(posts, key) ELSE posts
       /\ UNCHANGED <<key, newer, feed, outcome, cancelling, clicks>>

Submit == /\ ~Busy /\ newer = "none"
          /\ newer' = IF ack THEN "late" ELSE "early"
          /\ owner' = "next"
          /\ UNCHANGED <<key, ack, feed, cancel>>

Idle == UNCHANGED vars
Next == Stop \/ Settle \/ OtherFeed \/ FeedStopped \/ Ack \/ Submit \/ Idle
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Settle) /\ WF_vars(FeedStopped) /\ WF_vars(Ack)

TypeOK == /\ owner \in {"first","free","next"} /\ key \in 0..1
          /\ ack \in BOOLEAN /\ newer \in {"none","early","late"} /\ visible \in BOOLEAN
          /\ other \in BOOLEAN /\ target \in 0..2
          /\ outcome \in {"ready","posting","failed","confirmed"}
          /\ cancelling \in BOOLEAN /\ clicks \in 0..3 /\ Len(posts) <= 4
ExplicitRetries == Len(posts) >= clicks
NoDuplicates == Len(posts) <= clicks
SameRun == \A i \in 1..Len(posts) : posts[i] = 1
Displayed == Current = (IF visible THEN 1 ELSE IF other THEN 2 ELSE 0)
Released == ~visible /\ outcome = "confirmed" /\ newer = "none" => Busy = other
ClearTarget == ~visible => target = 0
NewOwner == newer # "none" => owner = "next"
Returns == (outcome = "posting") ~> (outcome # "posting")

FailedBeforeAck == ~ack /\ outcome = "failed"
RetryBeforeAck == ~ack /\ clicks = 2 /\ outcome = "posting"
FreeBeforeAck == ~ack /\ ~Busy /\ outcome = "confirmed"
LateAck == newer = "early" /\ ack
NewerBeforeStop == other /\ clicks = 0
RetryWithNewer == other /\ RetryBeforeAck
ShowNext == other /\ ~visible /\ Current = 2
====
