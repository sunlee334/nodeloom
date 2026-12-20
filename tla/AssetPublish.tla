---- MODULE AssetPublish ----
(* Source read at 3f069295a1a8b186b5e30b3f5d2dde70f2d59f1a plus local changes.
   server/storage/assets.ts:19-38 linkImage and writeImage for grid previews.
   For originals and thumbnails this covers a successful single link at
   99-112 before any batch rollback. CanvasCommit models the transaction
   and rollback of a newly created link. Model one shared hash path. Each writer
   owns a fresh UUID temp. A complete file is identified by its writer, so replacing
   an inode counts even for identical bytes. first remembers the original
   inode or the first successful publication.

   Assume accurate existsSync, valid prior data, atomic local link without
   replacement, EEXIST only on link, and no external changes or crashes.
   FailAt allows other errors before or during writing, linking or removing.
   A failed rm can leave a temp. Each enabled writer eventually runs and
   filesystem calls settle. Omit decoding, metadata and crash durability. *)
EXTENDS TLC
CONSTANTS Writers, Initial, FailAt
VARIABLES pc, temp, path, first, failed
published == <<path, first>>
vars == <<pc, temp, published, failed>>
Perms == Permutations(Writers)

Init ==
  /\ pc = [w \in Writers |-> "check"]
  /\ temp = [w \in Writers |-> "absent"]
  /\ path = Initial /\ first = Initial /\ failed = {}

Check(w) ==
  /\ pc[w] = "check"
  /\ pc' = [pc EXCEPT ![w] = IF path = "absent" THEN "open" ELSE "ok"]
  /\ UNCHANGED <<temp, published, failed>>

Open(w) ==
  /\ pc[w] = "open"
  /\ pc' = [pc EXCEPT ![w] = "write"]
  /\ temp' = [temp EXCEPT ![w] = "partial"]
  /\ UNCHANGED <<published, failed>>

Write(w) ==
  /\ pc[w] = "write"
  /\ pc' = [pc EXCEPT ![w] = "link"]
  /\ temp' = [temp EXCEPT ![w] = "full"]
  /\ UNCHANGED <<published, failed>>

Link(w) ==
  /\ pc[w] = "link" /\ path = "absent"
  /\ path' = IF temp[w] = "full" THEN w ELSE "partial"
  /\ first' = IF first = "absent" THEN path' ELSE first
  /\ pc' = [pc EXCEPT ![w] = "remove"]
  /\ UNCHANGED <<temp, failed>>

Exists(w) ==
  /\ pc[w] = "link" /\ path # "absent"
  /\ pc' = [pc EXCEPT ![w] = "remove"]
  /\ UNCHANGED <<temp, published, failed>>

Fail(w) ==
  /\ pc[w] \in FailAt
  /\ failed' = failed \cup {w}
  /\ pc' = [pc EXCEPT ![w] = IF @ = "remove" THEN "unclean" ELSE "remove"]
  /\ UNCHANGED <<temp, published>>

Remove(w) ==
  /\ pc[w] = "remove"
  /\ temp' = [temp EXCEPT ![w] = "absent"]
  /\ pc' = [pc EXCEPT ![w] = IF w \in failed THEN "error" ELSE "ok"]
  /\ UNCHANGED <<published, failed>>

Terminal == {"ok", "error", "unclean"}
Finished == \A w \in Writers : pc[w] \in Terminal
Done == Finished /\ UNCHANGED vars
Step(w) == Check(w) \/ Open(w) \/ Write(w) \/ Link(w) \/ Exists(w) \/ Fail(w) \/ Remove(w)
Next == Done \/ \E w \in Writers : Step(w)
Spec == Init /\ [][Next]_vars /\ \A w \in Writers : WF_vars(Step(w))

TypeOK ==
  /\ pc \in [Writers -> Terminal \cup {"check", "open", "write", "link", "remove"}]
  /\ temp \in [Writers -> {"absent", "partial", "full"}]
  /\ {path, first} \subseteq Writers \cup {"prior", "absent", "partial"}
  /\ failed \subseteq Writers

NoReplacement == path = first
NoPartial == path # "partial"
SuccessPublished == \A w \in Writers : pc[w] = "ok" => path # "absent"
Result == \A w \in Writers : pc[w] \in Terminal => (pc[w] # "ok") = (w \in failed)
Owned == \A w \in Writers :
  /\ pc[w] \in {"check", "open", "ok", "error"} => temp[w] = "absent"
  /\ pc[w] = "write" => temp[w] = "partial"
  /\ pc[w] = "link" \/ (pc[w] = "remove" /\ w \notin failed) => temp[w] = "full"
Settles == <>Finished

Reused == Finished /\ path = "prior"
LostRace == \E w \in Writers : pc[w] = "remove" /\ w \notin failed /\ path \in Writers \ {w}
PartialWrite == \E w \in failed : temp[w] = "partial"
LinkFailed == Finished /\ failed # {} /\ path = "absent"
RemoveFailed == \E w \in Writers : pc[w] = "unclean" /\ path = w /\ temp[w] = "full"
====
