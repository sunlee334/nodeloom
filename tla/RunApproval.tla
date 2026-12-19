---- MODULE RunApproval ----
(*
  Source read at 34a2b1fd0333845244963451374cf1a61b361544 plus local changes.
  src/runs/useExecution.ts:14-196 2bd9722a5b4f8f4c58cb7e08cfa05511f297ee1e
    executionInputs, ask, confirm, execute, resume, stop, proposal, choice
  src/canvas/blocks/context.ts:35-45 25ba222365d224cecf1de174f33715b2459c145c
    useImageChoice, pick, draft and data.selected
  shared/graph/engine.ts:19-28,304-331,376-487 528a5c8c93b976cede08dd0b81715e63b1b62de4
    prepare, needsChoice, interruptible, run, signal, candidates and hooks.job

  Browser execution path. One browser, one controller and a paid plan with a cached Select batch,
  no prior selection and one downstream request. Stop at the first dispatch.
  Inputs include provider, effective model and effort. Two distinct
  executionInputs strings represent different plans. Edits, including
  undo, change a downstream setting and preserve the batch. Assume immutable
  options, complete fingerprints and a synchronous current canvas snapshot.
  Each UI callback runs without reentry. Confirm starts the engine up to its
  first await. Stop can race the continuation after resume resolves choice.
  Only a runnable continuation must eventually run. No user input is fair.
  A restart follows cleanup, with a fresh phase and draft. Keep selected
  across attempts. FailAt allows an out-of-batch response from the caller.
  Omit rendering, pricing, direct free runs, prior generation and the network.
*)
EXTENDS Naturals

CONSTANTS Attempts, Images, AllowEdit, AllowStop, FailAt
Candidates == 1..Images
Inactive == {"idle", "rejected", "stopped", "invalid"}
Awake == {"ready", "aborting"}

VARIABLES pc, attempt, inputs, proposal, draft, selected, resolver, reply,
          aborted, sent, stoppedPreview
dialog == <<attempt, inputs, proposal>>
choice == <<draft, selected, resolver, reply>>
vars == <<pc, dialog, choice, aborted, sent, stoppedPreview>>

Init ==
  /\ pc = "idle" /\ attempt = 0 /\ inputs = 0 /\ proposal = 0
  /\ draft = 0 /\ selected = 0 /\ resolver = FALSE /\ reply = 0
  /\ aborted = FALSE /\ sent = 0 /\ stoppedPreview = FALSE

Ask ==
  /\ pc \in Inactive /\ attempt < Attempts
  /\ pc' = "confirm" /\ attempt' = attempt + 1 /\ proposal' = inputs
  /\ draft' = 0 /\ reply' = 0 /\ aborted' = FALSE
  /\ UNCHANGED <<inputs, selected, resolver, sent, stoppedPreview>>

Edit ==
  /\ AllowEdit = 1 /\ pc = "confirm"
  /\ inputs' = 1 - inputs
  /\ UNCHANGED <<pc, attempt, proposal, choice, aborted, sent, stoppedPreview>>

Dispatch(asset) == /\ pc' = "sent" /\ sent' = asset

Confirm ==
  /\ pc = "confirm"
  /\ IF proposal # inputs
     THEN /\ pc' = "rejected" /\ UNCHANGED <<resolver, sent>>
     ELSE IF selected # 0
     THEN /\ Dispatch(selected) /\ UNCHANGED resolver
     ELSE /\ pc' = "choosing" /\ resolver' = TRUE /\ UNCHANGED sent
  /\ UNCHANGED <<dialog, draft, selected, reply, aborted, stoppedPreview>>

Preview(asset) ==
  /\ pc \in {"choosing", "stopped"} /\ Images > 1
  /\ draft' = asset /\ UNCHANGED selected
  /\ UNCHANGED <<pc, dialog, resolver, reply, aborted, sent, stoppedPreview>>

\* Zero means Continue with the displayed candidate. A numbered dock
\* button directly calls resume with its own candidate.
Resume(button) ==
  /\ pc = "choosing" /\ resolver
  /\ button <= Images \/ attempt \in FailAt
  /\ reply' = IF button = 0 THEN IF draft = 0 THEN 1 ELSE draft ELSE button
  /\ pc' = "ready" /\ resolver' = FALSE
  /\ UNCHANGED <<dialog, draft, selected, aborted, sent, stoppedPreview>>

Stop ==
  /\ AllowStop = 1 /\ pc \in {"choosing", "ready"} /\ ~aborted
  /\ stoppedPreview' = (pc = "choosing" /\ draft # 0)
  /\ aborted' = TRUE /\ resolver' = FALSE
  /\ pc' = IF pc = "choosing" THEN "aborting" ELSE pc
  /\ UNCHANGED <<dialog, draft, selected, reply, sent>>

\* The continuation checks the signal even if the choice won Promise.race.
Finish ==
  /\ pc \in Awake
  /\ IF pc = "aborting" \/ aborted
     THEN /\ pc' = "stopped" /\ UNCHANGED <<selected, sent>>
     ELSE IF reply \notin Candidates
     THEN /\ pc' = "invalid" /\ UNCHANGED <<selected, sent>>
     ELSE /\ selected' = reply /\ Dispatch(reply)
  /\ draft' = 0
  /\ UNCHANGED <<dialog, resolver, reply, aborted, stoppedPreview>>

Done == (pc = "sent" \/ (pc \in Inactive /\ attempt = Attempts)) /\ UNCHANGED vars
Next ==
  \/ Ask \/ Edit \/ Confirm \/ Stop \/ Finish \/ Done
  \/ \E asset \in Candidates : Preview(asset)
  \/ \E button \in 0..(Images + 1) : Resume(button)

Spec == /\ Init /\ [][Next]_vars /\ WF_vars(Finish)

TypeOK ==
  /\ pc \in Inactive \cup Awake \cup {"confirm", "choosing", "sent"}
  /\ attempt \in 0..Attempts /\ inputs \in 0..1 /\ proposal \in 0..1
  /\ draft \in 0..Images /\ selected \in 0..Images /\ sent \in 0..Images
  /\ reply \in 0..(Images + 1)
  /\ resolver \in BOOLEAN /\ aborted \in BOOLEAN /\ stoppedPreview \in BOOLEAN

ApprovedInputs == pc \in Awake \cup {"choosing", "sent"} => inputs = proposal
OwnsResolver == resolver = (pc = "choosing")
PreviewIsLocal == pc # "sent" => selected = 0
ExplicitChoice ==
  /\ (sent # 0) = (pc = "sent")
  /\ sent # 0 => (~aborted /\ sent \in Candidates /\ sent = reply /\ sent = selected)

ChoiceReturns ==
  /\ aborted ~> (pc = "stopped")
  /\ (pc = "ready" /\ reply \in Candidates) ~> (pc \in {"sent", "stopped"})
  /\ (pc = "ready" /\ reply \notin Candidates) ~> (pc \in {"invalid", "stopped"})

ChangedRejected == pc = "rejected" /\ inputs # proposal
PreviewWaiting == pc = "choosing" /\ draft = 2
SecondSent == pc = "sent" /\ sent = 2
Interrupted == pc = "ready" /\ aborted
RestartWaiting == pc = "choosing" /\ attempt = 2 /\ stoppedPreview
BadCandidate == pc = "invalid"
====
