---- MODULE UploadDialog ----
(*
 Source read at 79d34f23b52788839783c7948618f02dcaefb838 plus local changes.
 src/app/App.tsx:154-161,183-200,257-278,355-404,434-483,860-873,
 998,1328-1353,1418-1433. Library calls files, which closes the library
 before awaiting uploadImages. insertImage patches an existing node or
 calls insertBlock. Neither continuation dismisses the current panel.
 src/uploadImages.ts:4-21 awaits api.upload and calls onUpload on success.
 open('characters') shares panel with close(). Unmount drops local drafts.
 src/character/CharacterStudio.tsx:227-244,355-360,570-581.
 edit saves the create prompt in local drafts. One sample text stands
 for all nonempty prompts. userPC records input independently of panel.
 src/app/App.tsx:1168,1261,1467-1485 and src/app/Canvases.tsx:334-353
 SaveTemplate captures source on mount. "original" stands for either a
 selection or the whole original canvas. An insert selects the new image.
 Observe the template source available to submit, excluding graph copying.

 One tab, one valid file and stable canvas, no other uploads, file transfer,
 run or node edits. Destination absent or one existing image. In the latter
 case token means files holds the only replacement token. No explicit user
 close, submit or navigation. Character Studio is loaded before typing.
 Each synchronous event handler or resumed promise runs to completion
 before the next input event, and the model observes its committed effects.
 API settlement has weak fairness for progress only. It can occur before,
 between or after the optional user actions. No storage or network model.
*)
CONSTANTS Replace, Reject
VARIABLES uploadPC, token, effect, userPC, panel, prompt, source
upload == <<uploadPC, token, effect>>
studio == <<panel, prompt>>
vars == <<upload, userPC, studio, source>>

Init == /\ uploadPC = "ready"
        /\ token = FALSE
        /\ effect = "none"
        /\ userPC = "idle"
        /\ panel = "library"
        /\ prompt = ""
        /\ source = "none"

Start == /\ uploadPC = "ready"
         /\ uploadPC' = "pending"
         /\ token' = Replace
         /\ panel' = "none"
         /\ UNCHANGED <<prompt, userPC, effect, source>>

Pending == uploadPC = "pending"

OpenStudio == /\ Pending /\ userPC = "idle" /\ panel = "none"
              /\ userPC' = "opened"
              /\ panel' = "characters"
              /\ UNCHANGED <<upload, prompt, source>>

OpenTemplate == /\ Pending /\ userPC = "idle" /\ panel = "none"
                /\ userPC' = "template"
                /\ panel' = "template"
                /\ source' = "original"
                /\ UNCHANGED <<upload, prompt>>

TypeDraft == /\ Pending /\ userPC = "opened" /\ panel = "characters"
             /\ userPC' = "typed"
             /\ prompt' = "draft"
             /\ UNCHANGED <<upload, panel, source>>

Success == /\ Pending /\ ~Reject
           /\ uploadPC' = "success"
           /\ token' = FALSE
           /\ UNCHANGED userPC

AfterImage == UNCHANGED studio

Insert == /\ Success /\ ~Replace
          /\ effect' = "insert"
          /\ UNCHANGED source
          /\ AfterImage

ReplaceImage == /\ Success /\ Replace /\ token
                /\ effect' = "replace"
                /\ UNCHANGED source
                /\ AfterImage

Failed == /\ Pending /\ Reject
          /\ uploadPC' = "failure"
          /\ token' = FALSE
          /\ UNCHANGED <<effect, userPC, studio, source>>

Settled == uploadPC \in {"success", "failure"}
Done == Settled /\ UNCHANGED vars
Next == Start \/ OpenStudio \/ OpenTemplate \/ TypeDraft \/ Insert \/ ReplaceImage \/ Failed \/ Done
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Insert) /\ WF_vars(ReplaceImage) /\ WF_vars(Failed)

TypeOK == /\ uploadPC \in {"ready", "pending", "success", "failure"}
          /\ userPC \in {"idle", "opened", "typed", "template"}
          /\ panel \in {"library", "none", "characters", "template"}
          /\ source \in {"none", "original", "image"}
          /\ prompt \in {"", "draft"}
          /\ effect \in {"none", "insert", "replace"}
          /\ token \in BOOLEAN
TokenOwned == token = (Pending /\ Replace)
ImageEffect == effect = (IF uploadPC # "success" THEN "none"
                         ELSE IF Replace THEN "replace" ELSE "insert")
PanelPreserved == userPC \in {"opened", "typed"} => panel = "characters"
TemplateScope == userPC = "template" => (panel = "template" /\ source = "original")
DraftPreserved == userPC = "typed" => (panel = "characters" /\ prompt = "draft")
Finishes == Pending ~> Settled

DraftPending == Pending /\ userPC = "typed" /\ panel = "characters" /\ prompt = "draft"
Inserted == uploadPC = "success" /\ effect = "insert" /\ userPC = "typed"
Replaced == uploadPC = "success" /\ effect = "replace" /\ userPC = "typed"
TemplateOpen == userPC = "template" /\ effect = "insert" /\ source = "original"
Rejected == uploadPC = "failure" /\ userPC = "typed"
====
