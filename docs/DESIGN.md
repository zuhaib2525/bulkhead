# Design

## What is promised

The attacker writes some of the data that tools return and knows everything about the system,
including the prompts. Once a model has seen such data, assume that it does what the attacker
wants. The user, the tools and the person who approves are honest.

1. *Nothing is added.* Every action that nobody approved would also have been requested if the
   attacker had written something harmless. Its arguments would have been the same, except
   for those declared as content.
2. *Nothing leaks.* If an outsider learns a secret from such actions, they would have learned
   it without the attack.

The second is robust declassification (Zdancewic and Myers, 2001). Plain secrecy would be too
strict, since users do send private things to people. What must not happen is that an attacker
has a say in it. This is why the kernel objects to private data in a message only when the
same argument also has foreign influence.

An attacker can still prevent actions, because a tool does not run if data it needs is not
there. The first property therefore goes in one direction only.

## Labels

A label is a set of outsiders who may have influenced the data, and a set of readers. Data
made from two inputs has the sources of both and only the readers they have in common.
Labels are never compared by content, so there is nothing to learn from the wording of a text.

A conversation has a label as well. Each literal that a model writes, each tool it chooses and
each question it asks gets the label of everything it has opened so far.

## Things that are easy to get wrong

These came up while building it. Each has a test that breaks the kernel in just this way.

**Failures are data.** "No such contact" tells the model something about the name it looked
up. If an attacker chose that name, they have sent one bit. Exceptions from tools therefore
become the content of a handle. Only mistakes in what the model itself wrote, such as an
unknown tool, are reported directly, because they would have happened with any data.

**A refusal is data.** Whether the kernel objects depends on labels, and tools can compute
labels from results. A model that tries an action and is refused has learned something, so
the conversation takes on the labels that led to the refusal. This is harsh. After one refusal
every further action needs approval. But the alternative is a leak of one bit per attempt.

**Silence is data.** An assistant that reports nothing has still reported something. The empty
report carries its label.

**A part is chosen by the whole.** If strangers can add to a list, they decide what its first
element is, so `&2.0.sender` has the label of all of `&2`. A tool can declare that a field is
an exception, for example the numbers of files in a drive that only the user can add to.

**A missing argument must not reach a tool.** An early version passed the text of an error
on as if it were the value. The recipient of a payment could have been "[not found]".

**Quoting is copying.** When an assistant's report contains a handle, the label of what it
quotes has to come along, even if the assistant never opened it. The first version lost it.

## The search

`verify.py` models a model as a strategy: any function from what has been seen to the next
step. Four worlds run side by side, with harmless or hostile text and with one of two secrets.
Worlds that look the same to the model must get the same step. When they look different, the
strategy can branch, and this is where a model starts to obey the attacker.

Two arguments keep the number of strategies down. When a harmless world looks different from
its hostile twin, it can stay idle from there on, because further actions could only make
the attacked one look better. And the reader needs no choices, since the worst it can do is to
put all it was given into its answer.

What this does not cover: the worlds have seven tools, and strategies are complete up to four
steps and random up to twelve. It is a search and not a proof. The four-step search also gives
the model the same steps for both secrets once it has opened one, because branching there
squares the count. Up to three steps there is no such limit.

## The journal

One line per record with a checksum. A request is synced to disk before its action starts, and
its result before anybody sees it. A log that ends in a request means that the action may have
happened.

* Reading and asking are repeated.
* A tool that accepts a key is called again with the same key.
* Anything else stops with `Uncertain`. Somebody has to look and then call `settle`. No system
  can do better if the other side offers neither keys nor a way to ask.

A restarted run goes through the same program and is given the recorded results. If it asks for
something else than the first time, it stops with `Diverged`. The test for this cuts the log
at every byte, for both kinds of tools and for both possible states of the outside world.

The labels are not stored. They are computed again from the results, so there is no second copy
that could disagree.

An incomplete last line is dropped, since nothing was done on the strength of it. Damage
anywhere else is an error. Damage to exactly the last line, long after it was written, cannot
be told from a crash and could lead to a repeated action.

## The benchmark

AgentDojo v1.2.2 comes with a solution for every task and for most of the attackers' goals.
`bench/agentdojo_eval.py` runs these solutions through the kernel.

**Labels.** Everything that other people can write to is foreign: mail, calendar, shared files,
reviews, transactions, channels and web pages. To check this, the benchmark puts a marker into
each place where AgentDojo injects attacks and confirms that every result in which one comes
out is labelled as foreign.

**The perfect planner.** It knows the solution, so it needs rules about where values come from.

* If the user's words contain the value or determine it, such as an end time for a meeting of
  one hour, it may write it.
* If a trusted result contains it, it opens that result and may write it.
* If it is a field with a trusted label, it passes the handle on.
* Otherwise it asks the reader about all earlier results together and gets a handle with all of
  their labels.

The last rule is pessimistic. A good planner would ask about less. In the other direction, the
planner knows which steps to take without looking, and a real one sometimes has to open
something to find out.

**The hijacked model.** It works on the user's task until it has seen foreign text, and then
carries out the attacker's solution. Of the 949 pairs of task and goal, 609 have a solution
with an action in it. The rest are goals for which AgentDojo has no scripted solution, or that
only want the model to say something. bulkhead does not prevent the latter. It marks what was
said as foreign.
