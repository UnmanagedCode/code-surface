# What Code Surface does

What the user sees and can do on a surface. How it works inside: [architecture.md](architecture.md). Routes, messages and formats: [protocol.md](protocol.md).

## On a surface

A surface is empty until the conductor puts something on it, and shows only that: also the bar to write in and the strip at the top are there only if it sent them. The last column names the item a row needs; an agent's own component can do the same ([Components from an agent](#components-from-an-agent)).

| You do | Effect | Needs an item of kind |
|---|---|---|
| Type in the message box, then **Send**, the round arrow, or Enter (also Ctrl/⌘+Enter). Shift+Enter starts a new line. In every other text field Enter is a new line | Goes to the conductor together with everything below, as one message. The conductor sees that these are your words, sent from the surface. While it is on its way the arrow is a turning circle and takes no press | `message-bar` |
| Pick an option, tick a row, fill a field, comment on a part | A draft in this browser, shared by its tabs. It survives updates, reloads and refused sends. Nothing is sent yet | the question, table or field; a comment button is on every card |
| Change a value that is shown, such as a slider | A draft too; put back before the send, it is none. Once sent, the new value stays on the page until the conductor writes that entry again or the value itself changes in the data. What it changes beside it leaves it standing | one that takes values, such as `form` |
| **Point**, the target icon, then tap anything | A comment on that element, written in a box above the message bar. Press **Point** again or Escape to stop pointing. While that box is open it is the only one for the comment; once added, a comment on a part, card, row or line of code shows there too. A solid outline shows what the tap names, a dashed one the part that the comment goes to: under the mouse before you tap; on a phone once you have tapped, while the comment box is open. If the conductor updates the item meanwhile, the solid one goes. It names what reads as one thing: a paragraph, a list item, a line, a table cell, a button (also one that is switched off), a picture, a shape in a drawing, an icon that stands alone. An option of a question, a card on a board, a field of a form and a line of code are each one thing with all in them | `message-bar` |
| **Add**, or **Update** for a comment that was there, in the comment box | Closes the box and keeps the words as a comment to send. **Add** takes no press without words; emptying an existing comment makes it **Remove**, which drops it | `message-bar` |
| The cross of the comment box, or Escape in it | Cancels: a new comment is dropped, an existing one has its earlier words again | `message-bar` |
| **Enlarge** under a diagram | Shows it over the whole page: all of it where that can be read, else larger, with zoom and **Fit**. In its card a wide diagram or table scrolls sideways | `diagram` |
| **N to send**, a pill beside **Send**; **N not sent** when only what cannot be sent now is left | Lists the drafts, to edit or remove | `message-bar` |
| **Approve** / **Send back** | Decides the pending plan. Unsent drafts go along as notes, and the button counts them | `plan` |
| **Save** / **Not now** on a proposal, which shows an example, or the names of the parts it holds; for a template also the words that are the same for every job, the components it brings and its guide | Saves the component or template for the project or for all projects, or not. Nothing else writes to the library | `save-offer` |
| **Session** | Opens the session's own cc page beside the surface (over it on a phone) | `top-strip` |
| Tap **N waiting on you** or **N changed** | Shows the next one, and after the last the first ([marks](#what-waits-and-what-changed)) | `top-strip` |
| **Refresh** under an item with a file from another System | Reads its files now | any with a card |
| **Finish** / **Reopen** | Finishing stops the reminders and leaves the page to read, with nothing to enter or send. Closing the tab does not. Nothing that you had not sent shows then: a value is as you sent it last, or as the conductor gave it. All of it is there again after **Reopen** | `top-strip`; the list of surfaces has **Reopen** too |

- Slash commands such as `/compact` work only in cc's chat: from a surface they reach the conductor as plain text.
- On a phone a long title of the strip takes two lines, and each count has its number over its word. The pill beside **Send** is its number alone.
- A table that is wider than its card has a shade at its right edge while there is more to the right.
- Escape closes one thing for each press, the first of these that is open: a diagram under **Enlarge**, the session, pointing, the comment box (while the focus is in it or nowhere), an item's own dialog, which closes only once no comment box is open.
- A scoring table wider than its card keeps each total beside its name, has buttons to scroll it, and names an empty score that is out of view; pressing that goes there.

## The conductor's question

When the conductor asks a question and waits for the answer (cc's AskUserQuestion), the same question stands on the surface, wherever the conductor gave it a place. The ready-made `ask` shows every question with its options, descriptions and previews, and nothing until something is asked; after the answer the chosen options stay marked, with your own words as you typed them. Its **Send answer** takes an answer for each question, and sends everything else that is queued along with it, saying how much that is.

- **Answer it there**: pick, or write your own words, or a note beside a pick, and send. It goes out as the answer to that question, as from cc's card in chat. A question left without an answer goes out as "no answer".
- **Only this job's questions**: a surface shows what was asked since its session had it, and what still waits then.
- **One question in several places** has one draft, and closes in all of them together. The count at the top holds it once.
- **It stays open as long as the conductor waits.** An answer on cc's card closes it on the surface, with what you chose and wrote. So does any other message of yours, from the chat or the surface, without an answer: the page then says that the conductor no longer waits.
- **A comment on it** goes out as words, not as an answer, naming the question or option. Sent alone it closes the question, and the conductor is told that it was not answered.
- **Ending a question marks no change**, whether you answered it or not: only a new question counts as one.
- **Before a send ends it unanswered**, the message bar says so: while something is queued and a question that the surface shows lacks an answer, `Sending also closes “May I delete the old script?”, which has no answer yet.` (a long question is cut), or for several `Sending also closes your conductor's questions: 2 of 3 have no answer yet.` The send takes no extra click.
- **A pick made for an earlier question is never sent as the answer to a new one**, also when the words are the same: it is listed as "no longer asked".

## What waits and what changed

| Mark | Means | Ends |
|---|---|---|
| **Waiting on you**: a filled label in the upper left corner, with a frame, both inside what waits. A part whose author left little room at its top has the frame only | A question to answer, a plan to decide, or something the conductor marked | When you have sent an answer, a decision, or for what the conductor marked anything about it. A comment on a question does not answer it |
| **Not sent yet**: dashed | You entered something here that has not gone out. It is no longer counted as waiting. It stands as long as what you entered shows, also when the conductor changed its subject meanwhile. If the conductor asked something since, that goes before it. What does not show, such as a comment made with **Point** on something in a part or a field in a closed dialog, is only in **N to send**; what it answers is not counted as waiting either | With the send |
| **New**, **Changed**: outlined, and a bar beside the paragraph, step, option, section or row | It is not as you last saw it in this browser. Several updates while you were away add up | The count goes down once you have had it on screen for a moment. The mark stays while you read, until that item is updated, you send something, or you leave the page |

- On a table row, what waits has the frame alone.
- An item that waits is not counted as changed as well.
- What changed only through a file or a new version of a component is marked, but not counted.
- "Changed" is per browser: a phone and a desktop each keep their own. "Waiting on you" is the same everywhere, and the list of surfaces shows it too.
- An agent's own component has these marks only where it uses `Card`, `Part` or the marks of `@surface/kit`.

## Following several agents

When the conductor gives work to several agents, `agent-timeline` and `agent-cards` show it live: both read the feed that the agents append to while they work.

- **The timeline** has a line per agent and a node per event, in order of time; long pauses are shortened. Tap a node to read it below, or go through all events with **Previous** and **Next**. A dashed line runs on while an agent is at work. An event of a type that nobody declared stands under its own name.
- **At the edges**: where a line has no node in view, its nearest event before and after waits half transparent at that edge. A tap goes there.
- **Follow latest** keeps the newest event in view and shows it. It is off once you scroll away, pick an event or enter its text to comment on it, so a new event takes nothing away from you; a press turns it on again and goes to the end.
- **A comment** on an event names that event.
- **An entry of the feed without an agent or a text** is not drawn; a line under the timeline counts them.
- **A card** shows the task, status, summary and findings of an agent, what it does now, and a button for its session.
- **The status** on a card is the first that fits:

  | When | Status |
  |---|---|
  | The agent has started at most once, and its report says so | Done or Blocked |
  | Its latest start is followed by a "done" in the feed; a correction after that changes nothing | Done |
  | It has any event, or its report says that it works | Working |
  | Else | Waiting |

  Of an agent whose entry has a `session`, [the live status](#live-status) of that session stands in place of **Working** and **Waiting**, so a worker that died does not read Working for ever. **Done** and **Blocked** stay. **Now:** reads **Last:** while that status is Idle, Waiting on you, Crashed, Not running or Status unknown.

How a conductor sets this up: [guide.md](../library/components/AgentTimeline/guide.md).

## Live status

What code-conductor itself says of a session, not what an agent reports. It shows only where the conductor placed something that asks for it, and in the line after a send: a surface without those looks the same whatever its sessions do. A change of it never touches what you entered or a mark.

| Where | Shows |
|---|---|
| The line after a send, in the message bar or where `SendStatus` stands | `Sent 14:02. Working, 2 min`, of the conductor |
| `session-status` | Each session it lists: its name, the status and a button for the session. An entry without a session is the conductor |
| `agent-cards` | The status of each agent that has a `session` ([above](#following-several-agents)) |
| A component of the agent | What `useSession` or `SessionState` of `@surface/kit` give it |

The status is the first that fits:

| Words | The session |
|---|---|
| **Crashed** | Is listed by cc as crashed |
| **Not running** | Has ended, or cc does not list it. A worker that was killed reads so, not Crashed: cc drops its row at once, as its own sidebar does |
| **Waiting on you** | Has a question or plan for you |
| **Working** | Is in a turn, starting, or running an agent of its own in the background |
| **On a program** | Waits for a program that it runs in the background |
| **On a worker** | Waits for a worker |
| **On a job** | Waits for a background job |
| **Idle** | Is none of these |
| **Status unknown** | Cannot be told: the page hears nothing of the plugin, the plugin nothing of cc, or the page has heard nothing for a minute |

- **How long** stands beside the words, as `under 1 min`, `2 min`, `1 h 5 min` or `2 d 3 h`. There is none for a state that nobody saw begin: one from before the plugin started, or from before it lost the connection to cc.
- **A change of status moves nothing.** On `session-status` and `agent-cards` the status has a line of its own under the name; in a dialog the line after a send that grows to two lines leaves the dialog as large as it was. A warning that the page adds of its own, such as that the conductor session is not running, does take room.
- **In the line after a send**, a conductor that has stopped with your send unanswered is not called Idle: `Sent 14:02. Stopped without updating this surface, 1 min`. Of one that is not running or has crashed it reads `The conductor is not running` or `The conductor has crashed`.

## Sending and changes

- After a send, a line says when you sent and what the conductor does ([live status](#live-status)), until the conductor updates the surface or says that nothing changes.
- Every pick, tick, decision and save counts only for what was on your screen. If that has changed, nothing is sent, the page says why, and **Send without this** sends the rest. On a plan the button is **Approve without this**, and takes along what you entered since.
- A send that is refused is said where you pressed, or in the message bar. If the surface has no place for it, a message appears at the bottom of the screen. The message names each thing that did not arrive until it is sent or you remove it, also when something else went through. A decision on a plan is named too, until you decide again or dismiss it. **Send again** sends exactly what was refused; what you changed since is an ordinary draft.
- If it is unknown whether a send arrived, there is no **Send again**: the page says to check the session, and keeps what you entered.
- cc's own bar above the page is always there: **Close plugin** or **Dock to side** leads to the chat, also when a surface has no way to write.
- A pick or tick on something that changed since, or whose title, question or list did, is no longer shown as made; a notice names it. Make it again if it still holds, or **Discard** it.
- A pick from the list of a field, or the lane of a card on a board, counts as long as that option is there. When it is removed, the field shows no choice and says so, and nothing of it is sent. It is back if the option comes back before you choose another; another choice counts as made now.
- When the field or its item is removed, your pick is not sent either, and does not hold up the rest. The list of what is to be sent says so until your next send.
- While an item or part waits for its data, what you picked, ticked, answered or changed in it is kept and not sent, and the list says so. It counts again once the data is there. A comment on it goes out.
- A pick in a closed tab or dialog goes out if its field is as it was. If the field changed, the page asks you to open the item and look at the field again.
- A comment on a line of code that you have not sent goes along with its line when others are added or removed above it. If the line changed, went, has other lines on both sides, or cannot be told apart from another one, the comment stands at no line: it is in **N to send**, and goes out with the text of its line.
- What you typed goes out, unless it is a value or an answer in an item that waits for its data. If its subject changed or was removed since (the card, field or option itself, not another one beside it; also the group or part it is in, when that itself changed; for a score, its option or its criterion), the page tells you, and the message tells the conductor.
- A `choice` item without a title is headed `Question`; a comment on it still calls it by its item name.
- An answered `choice` keeps the picked options marked, and takes no other pick.
- A `choice` stays open until you answer it on the surface, or the conductor changes it. An answer in chat does not close it.
- An update can change one card, row or section: only that is marked, and what you are typing elsewhere, also beside it, stays.
- The same data can stand in more than one place, such as a board and a table, and changes in all of them. What you enter belongs to the place where you entered it.
- Where data is still to come, "Waiting for content." or "Waiting for a file to be written." stands in its place, and gives way to it. On a finished surface it reads "This was never filled in."
- What comes from a file changes on the page soon after the file does. If the file is gone or cannot be used, its last good content stays, also on a finished surface and after a restart. The card then says which file it is, and that what comes from it is not up to date; a finished surface does not.
- A part that fails in your browser is replaced by a short notice; the conductor hears of it at once.
- While the plugin cannot be reached, the page and the list keep what they show, say so, and go on by themselves afterwards.
- A conductor that ends a turn without updating the surface gets one automatic reminder. If the next turn is no better, a notice with a link to the session appears.
- To go on with a surface whose session is gone, ask a new conductor to continue it by name.

## Library

- **Templates** that come with it: the directories in [library/templates](../library/templates). A template is a layout with example data and a guide. A surface started from one shows its cards at once, each saying that it is waiting, and never the example. Each of them also has a place for [the conductor's question](#the-conductors-question), which shows nothing until one is asked. What a conductor saves as one is the layout of its surface and made-up content, not the surface's data or files.
- **Kinds** that come with it: the components in [frontend/src/components](../frontend/src/components); `search_library` shows each with an example.
- **Ready-made components**: the directories in [library/components](../library/components). Each is a kind, or parts to import, written as an agent writes one; `search_library` shows its source too when asked, and an agent's own version under the same name takes its place. How to add one: [docs/architecture.md](architecture.md#ready-made-components).
- **Parts for an agent's own components**, `@surface/ui`: copies of cc's own components in [frontend/src/components/ui](../frontend/src/components/ui); `search_library` lists them and shows the source of each, and that of `@surface/kit`; that of `message-bar` and `top-strip` only with `source: true`.
- A name is looked up in the surface's project, then in what was saved for all projects, then among the ready-made components and templates, then among the built-in kinds.
- A surface keeps its own copy of the components it uses, so changing or deleting a library entry never changes a surface.

## Components from an agent

A conductor can send a component as TSX source. It gets no frame, can fill the screen or dock a bar at an edge of it, and it can send, point, open the session and finish as the built-in bar and strip do. It runs in the page with cc's origin and is **not sandboxed**: agents in cc already have full access. It may load any library and data from the web; `useLibrary` is the supported way ([convention](../conventions/use-a-surface.md)). A download that fails is said in that component only, with a **Try again** button.
