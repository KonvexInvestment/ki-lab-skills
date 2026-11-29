---
name: deep-plan
description: Deep plan for a hard task, reviewed by a second model. Deepens the task, interviews the user on the decisions that shape it, writes the plan, then runs up to three review rounds with Codex, Gemini or both before approval. Use when the user asks for a deep plan or a plan reviewed by Codex, Gemini or another model. When a large, risky or ambiguous task arrives without that request, offer it in one line and start only on a yes.
---

# Deep plan

A **deep plan** is deeper, not bigger: the task the user asked for, done the way a top professional would do it, starting from the rawest material and ending with **independent proof** that the result is right. A second model reviews the plan before anyone builds: Codex, Gemini or both, the **reviewer set**.

Speak to the user in their language. The user's own instructions (CLAUDE.md, AGENTS.md, memory) override every default below: question format, reviewer set, reviewer models and effort, round limits, file locations, commit rules.

## 1. Orient

Read the project's agent instructions and skim the code the task names. Check which reviewers are available, as [the reviewers reference](references/reviewers.md) describes under "Availability".

Done when you can name the subsystems and files the task touches, and know which reviewers are available.

## 2. Deepen

Apply this framing to the user's task, answering in the user's language:

> I want a deeper version of this task, not a bigger one. Before rewriting it: (1) say what a top professional in this field would do here that I'm not asking for; (2) name the rawest material they would start from instead of what has already been digested for me; (3) name the specific methods and tools they would use; (4) say what, other than you or me, would show the result is right. Then rewrite my prompt to ask for exactly that.

Per point:

1. Sort each professional addition into **depth** (makes the requested result more correct or more trustworthy: it goes into the plan) or **scope** (adds a result the user did not ask for: it becomes a question in step 4).
2. **Rawest material** is the primary source: code, database rows, raw API responses, logs, official specifications, vendor and exchange documentation. Notes, memory, earlier audits, dashboards and summaries are signposts that lead to it.
3. Name methods and tools concretely enough to run: the script, the query, the test technique, the reference dataset.
4. **Independent proof** comes from outside the conversation: tests against reference values from an independent source, official or third-party data, parity fixtures between two implementations, a replay on historical data, a live check with a stated expected value and time. A reviewer model's verdict is a second opinion, never proof, and so is the agreement of two reviewers.

Then rewrite the task as the **deepened task**.

Done when all four answers name task-specific files, sources, tools and checks, and the deepened task asks for exactly them.

## 3. Explore

Work from the rawest material named in step 2. Examine the task from each perspective that bears on it: the end user, domain correctness, data and persistence, external integrations, security and access, user interface, platforms, build and release, tests. When the project defines specialist review agents and the task squarely hits one domain, consult that one.

Done when every statement the plan will make about the current state has file:line or command output behind it, and the remaining unknowns are listed.

## 4. Interview

Show the user the four answers and the deepened task, then ask the questions whose answers change the plan: scope items from step 2, design forks, trade-offs only the user can weigh. Give each question options with their consequences and a recommendation argued by the benefit to the end user; effort is a consequence, never the reason. Everything else becomes a stated assumption in the plan.

Settle the reviewer set in the same interview. When the user's request or instructions name it, take that. With a single reviewer available, the set is that one, stated as an assumption. With both available, ask: **Codex** alone (reads the working tree as it is), **Gemini** alone (reads the committed state only), or **both** (two model families catch different problems; a round lasts as long as the slower reviewer). Recommend one reviewer for an ordinary task, and both only for a high-stakes one: live systems, money, security, or data that cannot be restored.

Use the user's own question format when they define one. Otherwise ask with AskUserQuestion: up to four questions per dialog, the recommended option first with "(Recommended)" in its label, more rounds as needed.

Done when every decision in the plan, the reviewer set included, is either the user's answer or a listed assumption.

## 5. Write the plan

Fill [the plan template](references/plan-template.md) and keep the plan **short**: as short as the task allows, every line changing what gets built or how it is proven. The core leads, so the decisive points sit on top instead of somewhere in the body. Save the plan in the project's existing plans folder when there is one, otherwise in `docs/plans/`, as `YYYY-MM-DD-<slug>-plan.md`, with the review log beside it as `YYYY-MM-DD-<slug>-review-log.md`. When a file of that name exists, continue it if it belongs to this task; otherwise add a suffix to the slug. Both stay uncommitted unless the user's rules say otherwise.

Done when every section is filled or marked "none", every main outcome has at least one independent proof, and no line could go without changing the build or a proof.

## 6. Review round 1

Build the round 1 prompt from [the review prompts](references/review-prompts.md) with the plan text inline and, per reviewer, its access block. The prompt goes to an external model: keep credentials and personal data out of it. Write each reviewer's prompt and output into a temporary directory and run every reviewer of the set in the background as [the reviewers reference](references/reviewers.md) describes; with both, start both jobs in the same turn so they run in parallel. Keep a copy of the plan as sent; the next round diffs against it. Wait until every job has finished.

A reviewer's round succeeded when it meets its success condition in the reviewers reference. Anything else is a failed round for that reviewer, including a reply that it could not read the files. Report the exact error to the user once. When another reviewer of the set succeeded, the round stands on that review; the failed one runs again, in this round or a later one, only when the user asks. When no reviewer succeeded, or none is available, offer a fresh subagent with the same prompt and the Codex access block as the reviewer. An accepted subagent reviews the remaining rounds too. When the user declines, the review ends and the plan goes to approval marked as unreviewed. The log names the reviewers of every round.

## 7. Integrate

With two reviewers, merge first: a problem both report is one finding that names both, at the higher severity unless the code shows the lower one fits. Check every finding against the code before you accept it.

Give every finding a disposition: **accepted** (the plan changes), **rejected** (with the reason), or **user decision** when it would overturn something the user decided. For a user decision, ask the user and keep their earlier choice until they answer. Then run the four questions from step 2 against the revised plan once more. Record each finding, its reviewer, its disposition and the change in the review log.

Done when every finding has a disposition in the log and the user has answered every user decision.

## 8. Review rounds 2 and 3

Round 2 is a **confirmation round**: send every active reviewer the follow-up prompt with the revised plan, its diff against the plan the previous round reviewed, and the earlier findings of all reviewers with their dispositions. Active are the reviewers of the set, minus any that failed and that the user has not called back. When round 1 returned no findings and the plan stayed unchanged, skip round 2 and go to approval. Run round 3 only when round 2 returns a P0 or P1, and only with the reviewers that returned one, with the same follow-up prompt. Integrate every round as in step 7. Three rounds is the ceiling; a P0 or P1 still open after the last round is a **blocker**.

When a reviewer keeps finding new edge cases at the same spot, stop and propose a structural simplification to the user. Every P2 and P3 still open in the review log, from any round and reviewer, goes into the plan's residual risks.

## 9. Approval

Present the plan to the user in chat: any blocker first, then the deepened task, the decisions, the steps, the independent proofs, the reviewer set with each reviewer's last verdict, what the review changed, what you rejected and why, and the residual risks. Implementation starts once the user approves, slice by slice: at the start of each slice, re-read the core and that slice's steps in the plan file instead of relying on the conversation, and meet the slice's completion criteria before the next slice begins. When the finished work later gets a code review, hand the reviewer the plan so it checks the work against it.
