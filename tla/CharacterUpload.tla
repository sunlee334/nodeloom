---- MODULE CharacterUpload ----
(*
  Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
  src/character/CharacterUpload.tsx:12-34 CharacterUpload, importPhotos,
    pending, uploaded, error, input.isConnected, addAssets and onUploaded.
  src/uploadImages.ts:4-21 uploadImages, active, api.upload, onUpload and errors.

  One dialog and one selection. Positions identify files, assets and error
  messages. Any subset of FailAt may reject. Each discrete event sees the
  previous pending update. A JS turn runs without reentry up to await or
  return. Callbacks do not throw. A queued update counts as delivered.
  Each await eventually settles and resumes, even after the input detaches.
  The user need never select or close. Detachment is permanent for this input.
  closedAt records the number of requests sent on close, count + 1 while
  connected. cache, tray and alert track this batch's effects only.
  Omit rendering, other batches, message text, network and storage internals.
*)
EXTENDS Naturals, Sequences
CONSTANTS Sizes, CanClose, FailAt

VARIABLES count, failed, pc, sent, settled, uploaded, errors, closedAt, pending, tray, alert, cache
Files == 1..count
selection == <<count, failed>>
batch == <<pc, sent, settled, uploaded, errors>>
dialog == <<closedAt, pending, tray, alert>>
vars == <<selection, batch, dialog, cache>>
Connected == closedAt = count + 1

Init ==
  /\ count \in Sizes /\ failed \in SUBSET (FailAt \cap Files)
  /\ pc = "ready" /\ sent = <<>> /\ settled = 0
  /\ uploaded = <<>> /\ errors = <<>>
  /\ closedAt = count + 1 /\ pending = FALSE
  /\ tray = <<>> /\ alert = <<>> /\ cache = <<>>

\* A second change event during the await must not start another upload.
Select ==
  /\ Connected /\ pc # "done" /\ ~pending
  /\ pc' = IF count = 0 THEN "done" ELSE "waiting"
  /\ pending' = (count > 0)
  /\ sent' = IF count = 0 THEN sent ELSE Append(sent, 1)
  /\ UNCHANGED <<selection, settled, uploaded, errors, closedAt, tray, alert, cache>>

Close ==
  /\ CanClose /\ Connected
  /\ closedAt' = Len(sent) /\ tray' = <<>> /\ alert' = <<>>
  /\ UNCHANGED <<selection, batch, pending, cache>>

Settle ==
  /\ pc = "waiting"
  /\ LET file == sent[Len(sent)] IN
       /\ uploaded' = IF file \in failed THEN uploaded ELSE Append(uploaded, file)
       /\ errors' = IF file \in failed THEN Append(errors, file) ELSE errors
  /\ settled' = settled + 1
  /\ UNCHANGED <<selection, closedAt>>
  /\ IF Connected /\ Len(sent) < count
     THEN /\ sent' = Append(sent, Len(sent) + 1)
          /\ UNCHANGED <<pc, pending, tray, alert, cache>>
     ELSE /\ pc' = "done" /\ UNCHANGED sent
          /\ cache' = uploaded'
          /\ IF Connected
             THEN /\ tray' = uploaded' /\ alert' = errors'
                  /\ pending' = FALSE
             ELSE UNCHANGED <<tray, alert, pending>>

Idle == pc # "waiting" /\ UNCHANGED vars
Next == Select \/ Close \/ Settle \/ Idle
Spec == Init /\ [][Next]_vars /\ WF_vars(Settle)

TypeOK ==
  /\ pc \in {"ready", "waiting", "done"} /\ pending \in BOOLEAN
  /\ count \in Sizes /\ failed \subseteq Files
  /\ closedAt \in 0..(count + 1) /\ settled \in 0..count
  /\ \A s \in {sent, uploaded, errors, tray, alert, cache} : s \in Seq(Files)

Sequential ==
  /\ sent = [i \in 1..Len(sent) |-> i]
  /\ Len(sent) = settled + (IF pc = "waiting" THEN 1 ELSE 0)
  /\ pc = "waiting" => pending
  /\ pc = "done" /\ Connected => settled = count
StopOnClose == Connected \/ Len(sent) = closedAt

\* Derive expected effects from selection order and outcomes, independently
\* of the arrays built by the loop.
Finished == [i \in 1..settled |-> i]
Successes == SelectSeq(Finished, LAMBDA i : i \notin failed)
Failures == SelectSeq(Finished, LAMBDA i : i \in failed)
Library == cache = IF pc = "done" THEN Successes ELSE <<>>
Dialog ==
  IF Connected /\ pc = "done"
  THEN tray = Successes /\ alert = Failures
  ELSE tray = <<>> /\ alert = <<>>
Returns == (pc = "waiting") ~> (pc = "done" /\ (~Connected \/ ~pending))

Empty == count = 0 /\ pc = "done" /\ sent = <<>> /\ ~pending
Waiting == Connected /\ pc = "waiting" /\ pending
Rejected == Connected /\ alert = <<1>> /\ tray = <<>>
Mixed == tray = <<1, 3>> /\ alert = <<2>>
ClosedEarly == count > 1 /\ closedAt = 1 /\ pc = "done" /\ cache = <<1>>
ClosedError == ~Connected /\ pc = "done" /\ errors = <<2>> /\ cache = <<1>> /\ pending
====
