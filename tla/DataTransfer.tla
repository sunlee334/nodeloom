---- MODULE DataTransfer ----
(* Source read at 34a2b1fd0333845244963451374cf1a61b361544 plus local
   server/migrate.ts (1-23, blob a504ea255de653522410b922e279e48056ab4a6a)
   and server/storage/migration.ts (blob 001618bdac6311e8c75abcfce4e5e875cbf114a3).
   migrate (279-357) copies an offline store, or verifies an existing target.
   digest, snapshot, inspect, checkRecords and inventory (32-214) read the source.
   pending (216-232) installs the origin marker. independent and verifyImages
   (234-277) check each new or retained file. Backup and source reread precede
   the sole public rename. A retry after rename verifies the existing target.

   One CLI at a time, disjoint paths and no other writer. LateWrite tests one
   extra DB commit between the initial and final reads. It cannot race either
   digest, alter the image inventory or arrive after the last read. Stop all
   writers before copying. Private scratch and empty subdirectories are never
   reused as files. Process death preserves successful local link and rename
   operations. Power loss, abandoned scratch space and cleanup failures are
   outside this model. No clock, network, lock or database contention.
   The DB token represents the logical snapshot including committed WAL rows.
   Assume SQLite backup isolation in private scratch, exact digest comparisons
   and accurate file, inode, space and record checks. Other I/O exceptions
   abort the command. Check-only mode has no publication step and is omitted.
   Calls eventually finish and the caller reruns the same command after each
   bounded crash. There is no fairness requirement on crashes or late writes. *)
EXTENDS Naturals, FiniteSets
CONSTANTS Images, Initial, Fault, MaxCrashes
VARIABLES pc, saved, i, source, changed, stage, images, db, published, links, crashes, bad
payload == <<images, db, links>>
storage == <<payload, stage, published>>
origin == <<source, changed, bad>>
vars == <<pc, saved, i, origin, storage, crashes>>

Files == 1..Images
Prior == Initial \in {"target", "edited"}
Visible == published > 0
FirstDB == CASE Initial = "edited" -> 3 [] Prior -> 1 [] OTHER -> 0
FirstImages == [k \in Files |-> CASE Prior -> "exact"
                                  [] k = 1 /\ Initial = "tampered" -> "damaged"
                                  [] k = 1 /\ Initial = "linked" -> "shared"
                                  [] OTHER -> "missing"]
Present(f) == Cardinality({k \in Files : f[k] # "missing"})
Terminal == {"ok", "refused"}
Init ==
  /\ pc = "start" /\ saved = 0 /\ i = 1
  /\ source = 1 /\ changed = FALSE
  /\ bad \in (IF Fault = "image" THEN Files ELSE {0})
  /\ stage = CASE Initial = "foreign" -> "other"
               [] Initial = "unfinished" -> "partial"
               [] Initial \in {"linked", "tampered"} -> "ours"
               [] OTHER -> "absent"
  /\ images = FirstImages /\ db = FirstDB /\ links = Present(images)
  /\ published = IF Prior THEN 1 ELSE 0
  /\ crashes = 0

Start ==
  /\ pc = "start"
  /\ pc' = IF Fault = "space" \/ (~Visible /\ stage \in {"other", "partial"})
           THEN "refused" ELSE "snapshot"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

Snapshot ==
  /\ pc = "snapshot"
  /\ saved' = source
  /\ pc' = "inspect"
  /\ UNCHANGED <<i, storage, origin, crashes>>

Inspect ==
  /\ pc = "inspect"
  /\ pc' = IF Fault = "records" THEN "refused"
           ELSE IF Visible \/ stage # "absent" THEN "readImage" ELSE "marker"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

WriteMarker ==
  /\ pc = "marker"
  /\ pc' = "claim"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

Claim ==
  /\ pc = "claim"
  /\ stage' = "ours"
  /\ pc' = "readImage"
  /\ UNCHANGED <<i, saved, payload, published, origin, crashes>>

ReadImage ==
  /\ pc = "readImage"
  /\ pc' = IF i > Images THEN "database"
           ELSE IF i = bad THEN "refused"
           ELSE IF ~Visible /\ images[i] = "missing" THEN "linkImage" ELSE "verifyImage"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

LinkImage ==
  /\ pc = "linkImage"
  /\ images' = [images EXCEPT ![i] = "exact"]
  /\ links' = links + 1
  /\ pc' = "verifyImage"
  /\ UNCHANGED <<i, saved, stage, published, db, origin, crashes>>

VerifyImage ==
  /\ pc = "verifyImage"
  /\ pc' = IF images[i] = "exact" THEN "readImage" ELSE "refused"
  /\ i' = i + 1
  /\ UNCHANGED <<saved, storage, origin, crashes>>

Backup ==
  /\ pc = "database"
  /\ pc' = IF ~Visible /\ db = 0 THEN "linkDatabase" ELSE "compare"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

LinkDatabase ==
  /\ pc = "linkDatabase"
  /\ db' = saved
  /\ pc' = "compare"
  /\ UNCHANGED <<i, saved, stage, images, links, published, origin, crashes>>

Compare ==
  /\ pc = "compare"
  /\ pc' = IF db = saved THEN "reread" ELSE "refused"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

Recheck ==
  /\ pc = "reread"
  /\ pc' = IF saved # source THEN "refused"
           ELSE IF Visible THEN "report" ELSE "listing"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

CheckListing ==
  /\ pc = "listing"
  /\ pc' = IF Fault = "extra" THEN "refused" ELSE "publish"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

Publish ==
  /\ pc = "publish"
  /\ published' = published + 1
  /\ pc' = "cleanup"
  /\ UNCHANGED <<i, saved, stage, payload, origin, crashes>>

Cleanup ==
  /\ pc = "cleanup"
  /\ stage' = "absent"
  /\ pc' = "report"
  /\ UNCHANGED <<i, saved, published, payload, origin, crashes>>

Report ==
  /\ pc = "report"
  /\ pc' = "ok"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

LateWrite ==
  /\ Fault = "late" /\ ~changed /\ ~Visible
  /\ pc \in {"inspect", "marker", "claim", "readImage", "linkImage", "verifyImage",
              "database", "linkDatabase", "compare", "reread"}
  /\ source' = 2 /\ changed' = TRUE
  /\ UNCHANGED <<pc, i, saved, storage, bad, crashes>>

Crash ==
  /\ pc \notin Terminal /\ pc # "down" /\ crashes < MaxCrashes
  /\ crashes' = crashes + 1
  /\ pc' = "down" /\ saved' = 0 /\ i' = 1
  /\ UNCHANGED <<storage, origin>>

Restart ==
  /\ pc = "down"
  /\ pc' = "start"
  /\ UNCHANGED <<i, saved, storage, origin, crashes>>

Done == pc \in Terminal /\ UNCHANGED vars
Step == Start \/ Snapshot \/ Inspect \/ WriteMarker \/ Claim
        \/ ReadImage \/ LinkImage \/ VerifyImage \/ Backup \/ LinkDatabase
        \/ Compare \/ Recheck \/ CheckListing \/ Publish \/ Cleanup \/ Report
Next == Step \/ LateWrite \/ Crash \/ Restart \/ Done
Spec == Init /\ [][Next]_vars /\ WF_vars(Step) /\ WF_vars(Restart)

TypeOK ==
  /\ pc \in Terminal \cup {"start", "snapshot", "inspect", "marker", "claim", "readImage",
       "linkImage", "verifyImage", "database", "linkDatabase", "compare", "reread",
       "listing", "publish", "cleanup", "report", "down"}
  /\ saved \in 0..2 /\ source \in 1..2 /\ changed \in BOOLEAN
  /\ db \in 0..3 /\ stage \in {"absent", "partial", "ours", "other"}
  /\ images \in [Files -> {"missing", "exact", "damaged", "shared"}]
  /\ links \in Nat /\ published \in Nat /\ crashes \in 0..MaxCrashes
  /\ i \in 1..(Images + 1) /\ bad \in 0..Images
SourcePreserved == source = (IF changed THEN 2 ELSE 1)
Ownership ==
  /\ Initial \in {"foreign", "unfinished"} => ~Visible /\ images = FirstImages /\ db = 0
  /\ ~Visible /\ (Present(images) > 0 \/ db # 0) => stage = "ours"
  /\ links = Present(images)
NoReplacement ==
  /\ published <= 1
  /\ Prior => Visible /\ db = FirstDB /\ images = FirstImages
Matches == db = source /\ (\A k \in Files : images[k] = "exact")
CompleteOnly == Visible /\ ~Prior =>
  /\ Fault \in {"none", "late"}
  /\ Matches
ReportValid == pc = "ok" => Visible /\ Matches /\ Fault \in {"none", "late", "extra"}
Terminates == <>(pc \in Terminal)
CanResume == (Fault = "none" /\ Initial \in {"fresh", "target"}) => <>(pc = "ok")

RetainedImage == pc = "verifyImage" /\ crashes > 0 /\ ~Visible /\ links > i
RetainedDB == pc = "database" /\ db # 0 /\ ~Visible /\ crashes > 0
AlreadyPublished == pc = "snapshot" /\ Visible /\ ~Prior
InterruptedClaim == pc = "down" /\ stage = "ours" /\ ~Visible /\ links = 0
DriftBlocked == pc = "refused" /\ changed /\ db # source
ImageBlocked == pc = "refused" /\ i = bad /\ bad > 0
====
