---- MODULE RunApproval ----
(*
  Source read at 3f069295a1a8b186b5e30b3f5d2dde70f2d59f1a plus local changes.
  src/runs/useExecution.ts:14-205 806b2a07712b48c8ea6212b89038a99ce2a8b561
    executionInputs, ask, confirm, execute, resume, stop, proposal, choice
  src/canvas/blocks/context.ts:45-62 e6eb5876534f1ab8ce7a569b343c59ff37dc17d4
    useImageChoice, pick, history, Block.previewAssetId and data.selected
  src/canvas/blocks/Blocks.tsx:429-490 cac861cbb6edf3e72d1dff816d537620d05f6c68
    Results and Action, gallery and Continue buttons
  src/app/App.tsx:256-272,966-980,1191-1209 415e985078c5a9d73ac2a7f43fb48e96ff585994
    patch, previewChoice and numbered buttons
  shared/runtime.ts:75-84 1c51de38bbc7143bc3a44501e6a66c5711abc655
    patchBlock clears previewAssetId on selection
  shared/graph/engine.ts:19-28,381-508,515-611 95685b7d60d6d9011a1e879569404089e758dd20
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
  A fresh canvas can have a saved gallery preview. A restart follows cleanup
  and retains the preview. Neither changes the execution inputs or selected.
  History can include one older image outside the fixed batch. Only candidates
  appear while choosing. All buttons target this node. FailAt injects a bad
  hooks.choose response below the UI's candidate check.
  Omit rendering, file transfer, pricing, free runs, regeneration and the network.
*)
EXTENDS Naturals

CONSTANTS Attempts, Images, AllowEdit, AllowStop, FailAt
Candidates == 1..Images
History == IF Images = 0 THEN {} ELSE 1..(Images + 1)
NoClick == Images + 2
Inactive == {"idle", "rejected", "stopped", "invalid"}
Awake == {"ready", "aborting"}

VARIABLES pc, attempt, inputs, proposal, preview, selected, resolver, reply,
          aborted, sent, stoppedPreview, picked, clicked
\* picked records the last gallery image and the attempt in which the user
\* previewed it (zero outside a run). clicked records the explicit button.
draft == IF preview \in Candidates THEN preview ELSE 0
dialog == <<attempt, inputs, proposal>>
choice == <<preview, selected, resolver, reply, picked, clicked>>
vars == <<pc, dialog, choice, aborted, sent, stoppedPreview>>

Init ==
  /\ pc = "idle" /\ attempt = 0 /\ inputs = 0 /\ proposal = 0
  /\ picked \in [asset : History \cup {0}, at : {0}]
  /\ preview = picked.asset /\ clicked = NoClick
  /\ selected = 0 /\ resolver = FALSE /\ reply = 0
  /\ aborted = FALSE /\ sent = 0 /\ stoppedPreview = FALSE

Ask ==
  /\ pc \in Inactive /\ attempt < Attempts
  /\ pc' = "confirm" /\ attempt' = attempt + 1 /\ proposal' = inputs
  /\ clicked' = NoClick /\ reply' = 0 /\ aborted' = FALSE
  /\ UNCHANGED <<inputs, preview, picked, selected, resolver, sent, stoppedPreview>>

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
  /\ UNCHANGED <<dialog, preview, picked, clicked, selected, reply, aborted, stoppedPreview>>

Preview(asset) ==
  /\ pc = "stopped" \/ (pc = "choosing" /\ Images > 1 /\ asset \in Candidates)
  /\ picked' = [asset |-> asset, at |-> IF pc = "choosing" THEN attempt ELSE 0]
  /\ preview' = asset /\ UNCHANGED selected
  /\ UNCHANGED <<pc, dialog, resolver, reply, clicked, aborted, sent, stoppedPreview>>

Resolve(asset) ==
  /\ pc = "choosing" /\ resolver
  /\ reply' = asset /\ pc' = "ready" /\ resolver' = FALSE
  /\ UNCHANGED <<dialog, preview, picked, selected, aborted, sent, stoppedPreview>>

\* Zero means Continue with the displayed candidate. A numbered dock
\* button directly calls resume with its own candidate.
Resume(button) ==
  LET asset == IF button = 0 THEN IF draft = 0 THEN 1 ELSE draft ELSE button
  IN /\ asset \in Candidates
     /\ clicked' = button
     /\ Resolve(asset)

BadResponse ==
  /\ attempt \in FailAt /\ UNCHANGED clicked
  /\ Resolve(Images + 1)

Stop ==
  /\ AllowStop = 1 /\ pc \in {"choosing", "ready"} /\ ~aborted
  /\ stoppedPreview' = (pc = "choosing" /\ draft # 0)
  /\ aborted' = TRUE /\ resolver' = FALSE
  /\ pc' = IF pc = "choosing" THEN "aborting" ELSE pc
  /\ UNCHANGED <<dialog, preview, picked, clicked, selected, reply, sent>>

\* The continuation checks the signal even if the choice won Promise.race.
Finish ==
  /\ pc \in Awake
  /\ IF pc = "aborting" \/ aborted
     THEN /\ pc' = "stopped" /\ UNCHANGED <<selected, sent>>
     ELSE IF reply \notin Candidates
     THEN /\ pc' = "invalid" /\ UNCHANGED <<selected, sent>>
     ELSE /\ selected' = reply /\ Dispatch(reply)
  /\ preview' = IF pc' = "sent" THEN 0 ELSE preview
  /\ UNCHANGED <<dialog, resolver, picked, clicked, reply, aborted, stoppedPreview>>

Done == (pc = "sent" \/ (pc \in Inactive /\ attempt = Attempts)) /\ UNCHANGED vars
Next ==
  \/ Ask \/ Edit \/ Confirm \/ Stop \/ Finish \/ Done \/ BadResponse
  \/ \E asset \in History : Preview(asset)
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

PreviewChoice ==
  /\ IF pc = "sent" THEN preview = 0 /\ clicked \in 0..Images
     ELSE preview = picked.asset
  /\ pc = "choosing" /\ picked.at = attempt => preview \in Candidates
  /\ pc = "ready" =>
       IF clicked = NoClick THEN attempt \in FailAt /\ reply \notin Candidates
       ELSE /\ clicked \in 0..Images
            /\ reply = IF clicked # 0 THEN clicked
                       ELSE IF picked.asset \in Candidates THEN picked.asset ELSE 1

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
SavedConfirmed == pc = "sent" /\ picked = [asset |-> 2, at |-> 0] /\ clicked = 0 /\ sent = 2
RetryConfirmed ==
  /\ pc = "sent" /\ attempt = 2 /\ stoppedPreview
  /\ picked = [asset |-> 2, at |-> 1] /\ clicked = 0 /\ sent = 2
HistoryIgnored == pc = "sent" /\ picked.asset = Images + 1 /\ clicked = 0 /\ sent = 1
====
