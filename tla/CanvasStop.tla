---- MODULE CanvasStop ----
(* Source read at bbb0971b849869d7acc1f48441c8b1b89e333927 plus local changes.
   src/runs/useQueue.ts:28-41,115-121,145-148 admission, release, stale owner check.
   src/runs/useQueue.ts:164-171,180-190 selected canvas, busy state, Stop.
   src/app/App.tsx:444-449,770-775 select canvas and stop.
   One current canvas, one tab and one JS callback per transition. Each
   submission owns its own canvas until ack. Acceptance combines receipt and
   a feed with that key. QueueStop separately checks the HTTP and feed paths.
   Stop here is either before POST or after acceptance with a visible run.
   Cancellation of an active run assumes eventual delivery, combined with the
   click. No clock, storage, crash, second tab or overlapping server runs
   for a single canvas. Multiple late releases per canvas collapse to one.
   No fairness is needed for safety. Users can always open a different canvas
   and return, or wait. wanted and actual are observation variables. *)
EXTENDS Naturals
CONSTANTS Width, Delay
Canvases == 1..Width
VARIABLES current, phase, locks, late, wanted, actual
vars == <<current, phase, locks, late, wanted, actual>>
Busy == current \in locks \/ phase[current] = "active"

Init == /\ current = 1 /\ phase = [c \in Canvases |-> "idle"]
        /\ locks = {} /\ late = {} /\ wanted = 0 /\ actual = 0

Switch(c) == /\ current # c /\ current' = c
             /\ UNCHANGED <<phase, locks, late, wanted, actual>>

Submit == /\ ~Busy /\ current \notin locks
          /\ phase' = [phase EXCEPT ![current] = "waiting"]
          /\ locks' = locks \cup {current}
          /\ UNCHANGED <<current, late, wanted, actual>>

Accept(c) == /\ c \in locks
             /\ phase' = [phase EXCEPT ![c] = "active"]
             /\ locks' = locks \ {c}
             /\ UNCHANGED <<current, late, wanted, actual>>

Target == current
Stop == /\ Busy
        /\ wanted' = current /\ actual' = Target
        /\ phase' = [phase EXCEPT ![Target] = "idle"]
        /\ locks' = locks \ {Target}
        /\ late' = IF Delay /\ Target \in locks THEN late \cup {Target} ELSE late
        /\ UNCHANGED current

StaleReturn(c) == /\ c \in late
                  /\ late' = late \ {c}
                  /\ UNCHANGED locks
                  /\ UNCHANGED <<current, phase, wanted, actual>>

Next == \/ \E c \in Canvases : Switch(c)
        \/ Submit
        \/ \E c \in Canvases : Accept(c)
        \/ Stop
        \/ \E c \in Canvases : StaleReturn(c)
Spec == Init /\ [][Next]_vars

TypeOK == /\ current \in Canvases /\ phase \in [Canvases -> {"idle","waiting","active"}]
          /\ wanted \in 0..Width /\ actual \in 0..Width
          /\ locks \subseteq Canvases /\ late \subseteq Canvases
OnlyVisible == wanted = actual
OwnerMatches == locks = {c \in Canvases : phase[c] = "waiting"}
BusyMatches == Busy <=> phase[current] # "idle"
OtherPending == phase[current] = "active" /\ locks # {}
TwoPending == Width = 2 /\ locks = Canvases
Replaced == current \in locks /\ current \in late
====
