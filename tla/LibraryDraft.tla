---- MODULE LibraryDraft ----
(*
  Source read at 2748e290cc2837cbd4973f91b1f5c9b86893cba7 plus local changes.
  src/app/Library.tsx 86-148, 151-153, 232-247, 282-361. One Library
  instance owns drafts and saving. browse and selection can change the
  displayed item without changing drafts. Each editDraft creates a new
  object, represented by its position in edits even for identical text.
  Zero means no displayed asset or no local edit. FavoriteAt identifies
  favorite toggles. Their recorded drafts are observations only.

  One JS event loop. Discrete user events see prior events' state updates.
  saveDraft and favorite share save's per-asset guard. A reply includes
  its finally and continuation before the next user event. Functional
  updates for separate assets commute. No reentrant programmatic submits.
  A pending callback can settle in any order, including after unmount.
  Closing drops the instance's state. Progress assumes eventual settlement
  and callback scheduling. No rendering, server write ordering or persistence.
*)
EXTENDS Naturals, Sequences

CONSTANTS Assets, Edits, Saves, FailAt, FavoriteAt
VARIABLES open, item, drafts, edits, calls, pending, saving
view == <<open, item>>
requests == <<calls, pending, saving>>
vars == <<view, drafts, edits, requests>>

Ids == 1..Assets
Empty == [a \in Ids |-> 0]
Settled == (DOMAIN calls) \ pending

Init ==
  /\ open = TRUE /\ item = 1
  /\ drafts = Empty /\ edits = <<>>
  /\ calls = <<>> /\ pending = {} /\ saving = {}

Browse(id) ==
  /\ open /\ id # item
  /\ item' = id
  /\ UNCHANGED <<open, drafts, edits, requests>>

Edit ==
  /\ open /\ item # 0 /\ Len(edits) < Edits
  /\ edits' = Append(edits, item)
  /\ drafts' = [drafts EXCEPT ![item] = Len(edits) + 1]
  /\ UNCHANGED <<view, requests>>

Submit(a) ==
  /\ open /\ Len(calls) < Saves
  /\ (a = item \/ Len(calls) + 1 \in FavoriteAt)
  /\ a \notin saving
  /\ saving' = saving \cup {a}
  /\ calls' = Append(calls, [asset |-> a, version |-> drafts[a]])
  /\ pending' = pending \cup {Len(calls) + 1}
  /\ UNCHANGED <<view, drafts, edits>>

Reply(i) ==
  /\ i \in pending
  /\ pending' = pending \ {i}
  /\ saving' = saving \ {calls[i].asset}
  /\ LET a == calls[i].asset IN
     drafts' = IF i \notin FavoriteAt /\ i \notin FailAt /\ drafts[a] = calls[i].version
               THEN [drafts EXCEPT ![a] = 0]
               ELSE drafts
  /\ UNCHANGED <<view, edits, calls>>

Close ==
  /\ open
  /\ open' = FALSE /\ item' = 0
  /\ drafts' = Empty
  /\ UNCHANGED <<edits, requests>>

Done == ~open /\ pending = {} /\ UNCHANGED vars
Next == \/ \E id \in 0..Assets : Browse(id)
        \/ Edit \/ Close \/ Done
        \/ \E a \in Ids : Submit(a)
        \/ \E i \in 1..Saves : Reply(i)
Spec == Init /\ [][Next]_vars /\ \A i \in 1..Saves : WF_vars(Reply(i))

TypeOK ==
  /\ open \in BOOLEAN /\ item \in 0..Assets
  /\ edits \in Seq(Ids) /\ Len(edits) <= Edits
  /\ drafts \in [Ids -> 0..Edits]
  /\ calls \in Seq([asset : Ids, version : 0..Edits])
  /\ Len(calls) <= Saves /\ pending \subseteq (DOMAIN calls)

OnePerAsset ==
  /\ saving = {calls[i].asset : i \in pending}
  /\ \A i, j \in pending : i # j => calls[i].asset # calls[j].asset

\* Reconstruct the latest unsaved edits from input events and successful replies.
Latest(a) ==
  LET versions == {v \in DOMAIN edits : edits[v] = a}
  IN IF versions = {} THEN 0 ELSE CHOOSE v \in versions : \A u \in versions : u <= v

Retained ==
  open => \A a \in Ids :
    LET saved == \E i \in Settled \ (FailAt \cup FavoriteAt) :
                   calls[i] = [asset |-> a, version |-> Latest(a)]
    IN drafts[a] = IF saved THEN 0 ELSE Latest(a)
Released == ~open => drafts = Empty
Returns == \A i \in 1..Saves : (i \in pending) ~> (i \in Settled)

Filtered == item = 0 /\ drafts # Empty
Switched == item # 0 /\ drafts[item] # 0 /\
            \E i \in pending : item # calls[i].asset /\ calls[i].version # 0
NewerEdit == \E i \in pending : calls[i].version # 0 /\ drafts[calls[i].asset] > calls[i].version
Failed == \E i \in Settled \cap FailAt : drafts[calls[i].asset] # 0
Overlapping == \E i, j \in pending \ FavoriteAt :
  calls[i].asset # calls[j].asset /\ calls[i].version # 0 /\ calls[j].version # 0
Retried == \E i \in Settled \cap FailAt, j \in pending :
  i < j /\ calls[i] = calls[j] /\ calls[i].version # 0
FavoriteSaved == \E i \in (Settled \ FailAt) \cap FavoriteAt :
  calls[i].version # 0 /\ drafts[calls[i].asset] = calls[i].version
ClosedDuringSave == ~open /\ pending # {}
====
