---- MODULE DirectorSave ----
(* Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
   src/campaign/Director.tsx:79-103,154-174,218-250 save, original,
   profile, saveLabel and saveState. src/character/profiles.ts:8-11
   upsertProfile preserves the selected object reference.
   src/app/App.tsx:1353-1366 passes workspace, saveState and saveProfiles.
   src/app/workspace.ts:51-97,112-122,203-215 useWorkspace.change/flush
   update value, dirty, sending and saveState.

   One JS event loop. Start with a clean, unblocked workspace and a valid
   new profile. Keep the modal open. One click uses the same fresh object
   reference "next" in Director and the profiles array. One local
   edit may replace the selection while the PUT is pending. No further
   submissions, feed events, retries, unloads or manual flushes. Observe
   each event handler and its render as one step without concurrent input.
   The 180 ms debounce fires and one PUT completes. Reply models its result
   at the caller boundary, with 200 representing success. No network loss,
   duplication, timeout, crash, server logic, storage or isolation claims.
   Weak fairness assumes enabled timer and response callbacks run. *)
EXTENDS Naturals
CONSTANT Reply
VARIABLES pc, profile, profiles, dirty, saveState, confirmed
refs == <<profile, profiles>>
vars == <<pc, refs, dirty, saveState, confirmed>>

ShowSaved(p, ps, state) == p \in ps /\ state = "saved"

Init == /\ pc = "draft"
        /\ profile = "draft"
        /\ profiles = {}
        /\ dirty = FALSE
        /\ saveState = "saved"
        /\ confirmed = ShowSaved(profile, profiles, saveState)

Submit == /\ pc = "draft"
          /\ pc' = "debounce"
          /\ profile' = "next"
          /\ profiles' = profiles \cup {"next"}
          /\ dirty' = TRUE
          /\ saveState' = "saving"
          /\ confirmed' = ShowSaved(profile', profiles', saveState')

Send == /\ pc = "debounce" /\ dirty
        /\ pc' = "sent"
        /\ UNCHANGED <<refs, dirty, saveState, confirmed>>

Edit == /\ pc = "sent" /\ profile = "next"
        /\ profile' = "edited"
        /\ confirmed' = ShowSaved(profile', profiles, saveState)
        /\ UNCHANGED <<pc, profiles, dirty, saveState>>

Settle == /\ pc = "sent"
          /\ pc' = "settled"
          /\ dirty' = (Reply # 200)
          /\ saveState' = CASE Reply = 200 -> "saved"
                            [] Reply = 409 -> "conflict"
                            [] Reply = 503 -> "failed"
          /\ confirmed' = ShowSaved(profile, profiles, saveState')
          /\ UNCHANGED refs

Done == pc = "settled" /\ UNCHANGED vars
Next == Submit \/ Send \/ Edit \/ Settle \/ Done
Spec == Init /\ [][Next]_vars /\ WF_vars(Send) /\ WF_vars(Settle)

TypeOK == /\ pc \in {"draft", "debounce", "sent", "settled"}
          /\ profile \in {"draft", "next", "edited"}
          /\ profiles \subseteq {"next"}
          /\ dirty \in BOOLEAN
          /\ saveState \in {"saved", "saving", "conflict", "failed"}
          /\ confirmed \in BOOLEAN
NoRejectedConfirmation == (pc = "settled" /\ Reply \in {409, 503}) => ~confirmed
NoPendingConfirmation == pc \in {"debounce", "sent"} => ~confirmed
EditUnconfirmed == profile = "edited" => ~confirmed
SuccessConfirmed == (pc = "settled" /\ Reply = 200 /\ profile # "edited") => confirmed
SaveReturns == (pc = "debounce") ~> (pc = "settled")

Pending == pc = "sent" /\ dirty /\ saveState = "saving" /\ profile \in profiles
Accepted == pc = "settled" /\ Reply = 200 /\ ~dirty /\ saveState = "saved" /\ confirmed
Edited == pc = "settled" /\ Reply = 200 /\ profile = "edited" /\ ~confirmed
Conflict == pc = "settled" /\ Reply = 409 /\ dirty /\ saveState = "conflict"
Failed == pc = "settled" /\ Reply = 503 /\ dirty /\ saveState = "failed"
====
