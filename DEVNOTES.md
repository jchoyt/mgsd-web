This file exists so I remember important things about dealing with Claude

## on making manual changes
Honestly, you can't really break me mechanically — I re-read the actual code every session and verify things against it before I act. The one real failure mode is me **trusting a stale doc over the real code**. So almost everything below is about keeping the docs honest. In priority order:

1. **Keep CLAUDE.md truthful — this is the big one.** It's auto-loaded and I treat it as authoritative context. If you change architecture, a convention, or how something works, either update CLAUDE.md in the same change or leave me the note you mentioned. A stale CLAUDE.md is the most likely thing to send me down the wrong path. (Same goes if you notice it's already drifted — just say so.)

2. **Put the *why* in commit messages.** `git log` is my memory of what happened and why. A one-line rationale in the message is more durable than a code comment and far better than me guessing. Small, logical commits help me follow the story. Committing your changes is ideal; if you leave something uncommitted, a heads-up (like you said for CLAUDE.md) covers it.

3. **Leave a breadcrumb for half-finished work.** If you start something and stop, drop a `# TODO(jeff): …` at the spot or a line in CLAUDE.md's **Status** section. Otherwise I might read partial work as finished and build on a wrong assumption.

4. **If you hand-edit `content/user.json` directly, keep it valid JSON.** The app loads the whole per-user doc on boot, so a stray comma there takes the whole thing down. (Editing tiddlers *through the app* is always safe.)

5. **Don't sweat matching my comment style.** I actually adapt to whatever the surrounding code looks like, so write comments however reads naturally to you — consistency within a file matters more than matching me.

And the single highest-value thing: when you hand it back, a one-liner like *"since last time I changed X because Y"* saves me re-deriving it. Your plan (commit forward, flag uncommitted CLAUDE.md edits, comment as you go) already covers the essentials — you're set.
