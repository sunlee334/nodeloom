---- MODULE CodexTurn ----
(*
  Source read at 34144de2ca11319b692b962da99b594d9a242d24 plus local changes.
  bridge/codex.ts:48-353 e23b13aec2a294b0954c2bd5fee3b9d16db011a8
    session, mcpFlags, list, listModels, runTurn, imageData, call, receive,
    child, stop,
    sequence, early, threadId, turnId, answer and outputs
  bridge/service.ts:23-60 a4daa80a736298702a1b4c29a1c716d617d470bf
    bridge, POST /run, busy, cancel and res

  One approved, parsed request on an idle bridge. Image = 1 uses execFile
  for MCP flags before spawning the private stdio child. Assume Node owns
  and settles this preflight even on abort or its 10 s timeout. Explicit
  child cleanup applies only to stdio. Image = 0 covers text requests.
  No retries, restart, durable state or competing client. Each RPC name
  represents its unique sequence id. One reply summarizes all model or
  MCP pages and their checks. Assume correct flag construction, stable
  configuration and accurate server status. The selected pair stands for
  a non-default GPT model and effort. FailAt supplies alternative replies.
  One item stands for a final answer or the requested batch. Assume correct
  parsing, payload validation, file checks and duplicate image detection.

  The wire holds future lines on the child's FIFO stdout. A send schedules
  the reply, possibly with Early notifications ahead of the turn id. The
  child can remain silent (loss), repeat lines or exit at any await. A lost
  request looks like a lost reply to this caller. No remote effect or
  charge is inferred from a write. Aborting leaves pending lines intact.
  Stop is the first observed cause. Ignore error message precedence.
  Node executes each continuation and its synchronous writes without
  reentry. No callbacks interrupt the replay of buffered notifications.
  The active timer can fire at any wait, with no elapsed time. Progress
  assumes runnable callbacks run, the timer eventually fires if needed,
  and local image reads settle. No fairness for faults or user actions.
  owned means a finally obligation to close the reader, destroy stdin and
  request SIGKILL. Assume these calls do not throw. No OS exit confirmation,
  parent crash, catalog-only sessions or HTTP delivery guarantee.
*)
EXTENDS Naturals, Sequences

CONSTANTS Image, Early, FailAt, Faults
Calls == {"initialize", "account", "models", "thread", "turn"}
         \cup (IF Image = 1 THEN {"mcp"} ELSE {})
Steps == [initialize |-> "account", account |-> "models", models |-> "thread",
          thread |-> IF Image = 1 THEN "mcp" ELSE "turn", mcp |-> "turn", turn |-> "events"]
Rejections(p) ==
  CASE p = "account" -> {"login"}
    [] p = "models" -> {"model", "effort", "vision"}
    [] p = "thread" -> {"changedModel", "changedEffort", "unsafe"}
    [] p = "mcp" -> {"tools"}
    [] p = "turn" -> {"interrupted"}
    [] OTHER -> {}
OtherThread == {"threadItem", "threadEnd"}
OtherTurn == {"turnItem", "turnEnd"}
Foreign == OtherThread \cup OtherTurn
Failures == {"failed", "rerouted"}
Events == Foreign \cup Failures \cup {"item", "complete"}
Pair == <<"selected", "requested">>

VARIABLES pc, busy, owned, stop, flags, wire, early, lost, copies, checks, sent,
          accepted, output, published
session == <<busy, owned, stop, flags>>
pipe == <<wire, early, lost, copies>>
evidence == <<checks, sent, accepted, output, published>>
vars == <<pc, session, pipe, evidence>>

Init ==
  /\ pc = "entry" /\ busy = FALSE /\ owned = FALSE /\ stop = "none"
  /\ flags = "none"
  /\ wire = <<>> /\ early = <<>> /\ lost = FALSE /\ copies = 0
  /\ checks = [p \in Calls |-> "pending"] /\ sent = <<>>
  /\ accepted = {} /\ output = "none" /\ published = FALSE

\* Lines 48-79, 251-277. Only image generation waits for codex mcp list.
Launch ==
  /\ pc' = "initialize" /\ owned' = TRUE /\ wire' = <<"initialize">>

Begin ==
  /\ pc = "entry" /\ stop = "none" /\ busy' = TRUE
  /\ IF Image = 1
     THEN /\ pc' = "preflight" /\ UNCHANGED <<owned, wire>>
     ELSE Launch
  /\ UNCHANGED <<stop, flags, early, lost, copies, evidence>>

Preflight ==
  /\ pc = "preflight"
  /\ \E result \in {"ok"} \cup ({"badFlags"} \cap FailAt) :
       /\ flags' = IF stop = "none" THEN result ELSE "stopped"
       /\ IF result = "ok" /\ stop = "none"
          THEN /\ Launch /\ UNCHANGED busy
          ELSE /\ pc' = "done" /\ busy' = FALSE /\ UNCHANGED <<owned, wire>>
  /\ UNCHANGED <<stop, early, lost, copies, evidence>>

Replaying == pc = "events" /\ early # <<>>
Reading == pc \in Calls \cup {"events"} /\ ~Replaying
Waiting == pc = "preflight" \/ Reading \/ (Image = 1 /\ pc = "validate")
CanRead == Reading /\ stop = "none" /\ wire # <<>>

\* A notification can precede the turn/start response (lines 186-205, 304-307).
TurnLines(event) ==
  LET lines == CASE event = "ok" -> <<"item", "complete">>
                 [] event = "failed" -> <<"item", "failed">>
                 [] OTHER -> <<event, "item", "complete">>
  IN SubSeq(lines, 1, Early) \o <<"turn">> \o SubSeq(lines, Early + 1, Len(lines))

\* Lines 148-201, 298-332. Capture actual responses separately from the gates.
Reply ==
  /\ CanRead /\ pc \in Calls /\ Head(wire) \in Calls
  /\ Head(wire) = pc
  /\ \E status \in {"ok"} \cup ((Rejections(pc) \cup {"rpcError"}) \cap FailAt) :
       /\ checks' = [checks EXCEPT ![pc] = IF Head(wire) = pc THEN status ELSE "stale"]
       /\ IF status # "ok"
          THEN /\ pc' = "failed" /\ wire' = Tail(wire) /\ UNCHANGED sent
          ELSE /\ pc' = Steps[pc]
               /\ IF Steps[pc] = "turn"
                  THEN /\ sent' = Append(sent, Pair)
                       /\ \E event \in {"ok"} \cup ((Foreign \cup Failures) \cap FailAt) :
                            wire' = Tail(wire) \o TurnLines(event)
                  ELSE /\ UNCHANGED sent
                       /\ wire' = IF pc = "turn" THEN Tail(wire) ELSE Append(Tail(wire), Steps[pc])
  /\ UNCHANGED <<session, early, lost, copies, accepted, output, published>>

SkipReply ==
  /\ CanRead /\ Head(wire) \in Calls /\ Head(wire) # pc
  /\ wire' = Tail(wire)
  /\ UNCHANGED <<pc, session, early, lost, copies, evidence>>

Buffer ==
  /\ CanRead /\ pc = "turn" /\ Head(wire) \in Events
  /\ early' = Append(early, Head(wire)) /\ wire' = Tail(wire)
  /\ UNCHANGED <<pc, session, lost, copies, evidence>>

\* Only matching notifications can contribute to the result (lines 205-245).
Observe ==
  /\ pc = "events" /\ (CanRead \/ Replaying)
  /\ LET event == IF Replaying THEN Head(early) ELSE Head(wire) IN
       /\ event \in Events
       /\ early' = IF Replaying THEN Tail(early) ELSE early
       /\ wire' = IF Replaying THEN wire ELSE Tail(wire)
       /\ IF event \in OtherThread \/ event \in OtherTurn
          THEN UNCHANGED <<pc, accepted>>
          ELSE /\ accepted' = accepted \cup {event}
               /\ pc' = CASE event \in Failures -> "failed"
                          [] event \in {"item", "threadItem", "turnItem"} -> "events"
                          [] OTHER -> "validate"
  /\ UNCHANGED <<session, lost, copies, checks, sent, output, published>>

Validate ==
  /\ pc = "validate"
  /\ output' \in {"ok"} \cup ({"invalid"} \cap FailAt)
  /\ pc' = IF "item" \in accepted /\ output' = "ok" THEN "ready" ELSE "failed"
  /\ UNCHANGED <<session, pipe, checks, sent, accepted, published>>

\* Keep the original line in flight alongside a copy. No turn is retried.
Duplicate ==
  /\ "duplicate" \in Faults /\ CanRead /\ copies < 2
  /\ wire' = <<Head(wire)>> \o wire /\ copies' = copies + 1
  /\ UNCHANGED <<pc, session, early, lost, evidence>>

Lose ==
  /\ "loss" \in Faults /\ CanRead /\ ~lost
  /\ wire' = Tail(wire) /\ lost' = TRUE
  /\ UNCHANGED <<pc, session, early, copies, evidence>>

Signal(reason) ==
  /\ stop = "none" /\ stop' = reason
  /\ UNCHANGED <<pc, busy, owned, flags, pipe, evidence>>

Cancel == "cancel" \in Faults /\ (pc = "entry" \/ Waiting) /\ Signal("cancel")
Crash == "crash" \in Faults /\ Waiting /\ Signal("exit")
Timeout == Waiting /\ Signal("timeout")

\* The reader wakes even with no line. Pending file reads use the final guard.
Abort ==
  /\ stop # "none" /\ (pc = "entry" \/ Reading)
  /\ pc' = IF pc = "entry" THEN "done" ELSE "failed"
  /\ UNCHANGED <<session, pipe, evidence>>

\* Lines 331-344 and service.ts:47-52. Cleanup precedes the visible result.
Finish ==
  /\ pc \in {"ready", "failed"}
  /\ published' = (pc = "ready" /\ stop = "none")
  /\ owned' = FALSE /\ busy' = FALSE /\ pc' = "done"
  /\ UNCHANGED <<stop, flags, pipe, checks, sent, accepted, output>>

Done == pc = "done" /\ UNCHANGED vars
Next == \/ Begin \/ Preflight \/ Reply \/ SkipReply \/ Buffer \/ Observe \/ Validate
        \/ Duplicate \/ Lose \/ Cancel \/ Crash \/ Timeout \/ Abort \/ Finish \/ Done
Spec == /\ Init /\ [][Next]_vars
        /\ WF_vars(Begin) /\ WF_vars(Preflight) /\ WF_vars(Reply) /\ WF_vars(SkipReply) /\ WF_vars(Buffer)
        /\ WF_vars(Observe) /\ WF_vars(Validate) /\ WF_vars(Timeout)
        /\ WF_vars(Abort) /\ WF_vars(Finish)

TypeOK ==
  /\ pc \in Calls \cup {"entry", "preflight", "events", "validate", "ready", "failed", "done"}
  /\ busy \in BOOLEAN /\ owned \in BOOLEAN /\ published \in BOOLEAN
  /\ stop \in {"none", "cancel", "timeout", "exit"}
  /\ flags \in {"none", "ok", "badFlags", "stopped"}
  /\ wire \in Seq(Calls \cup Events) /\ early \in Seq(Events)
  /\ lost \in BOOLEAN /\ copies \in 0..2
  /\ checks \in [Calls -> {"pending", "ok", "stale"} \cup FailAt]
  /\ sent \in Seq({<<"selected", "requested">>, <<"selected", "default">>, <<"fallback", "requested">>})
  /\ accepted \subseteq Events /\ output \in {"none", "ok", "invalid"}

Authorized ==
  /\ owned => flags = (IF Image = 1 THEN "ok" ELSE "none")
  /\ pc = "thread" => checks["account"] = "ok" /\ checks["models"] = "ok"
  /\ Len(sent) > 0 => /\ \A p \in Calls \ {"turn"} : checks[p] = "ok"
                      /\ sent[1] = <<"selected", "requested">>
DispatchOnce == Len(sent) <= 1
Correlated ==
  /\ \A p \in Calls : checks[p] # "stale"
  /\ accepted \cap Foreign = {}
  /\ accepted # {} => checks["turn"] = "ok"
PublishAfterSuccess ==
  published => /\ pc = "done" /\ stop = "none" /\ Len(sent) = 1
               /\ accepted = {"item", "complete"} /\ output = "ok"
Released == /\ busy = (pc \notin {"entry", "done"})
            /\ owned = (busy /\ pc # "preflight")
NoLateReplies == [][stop # "none" => UNCHANGED <<checks, sent, accepted>>]_vars
Returns == <> (pc = "done" /\ ~owned /\ ~busy)

PreflightDenied == pc = "done" /\ flags = "badFlags" /\ checks["initialize"] = "pending"
ToolsDenied == pc = "done" /\ checks["mcp"] = "tools" /\ sent = <<>>
StartDenied == pc = "done" /\ checks["turn"] = "interrupted" /\ accepted = {}
LoginDenied == pc = "done" /\ checks["account"] = "login" /\ sent = <<>>
Unsupported == pc = "done" /\ checks["models"] = "effort" /\ sent = <<>>
Changed == pc = "done" /\ checks["thread"] = "changedModel" /\ sent = <<>>
Buffered == pc = "turn" /\ early = <<"item", "complete">>
Succeeded == published
Rejected == pc = "done" /\ "failed" \in accepted
LateCancel == pc = "done" /\ stop = "cancel" /\ output = "ok" /\ ~published
LostReply == pc = "done" /\ lost /\ stop = "timeout" /\ Len(sent) = 1 /\ wire = <<>>
Exited == pc = "done" /\ stop = "exit" /\ Len(sent) = 1
====
