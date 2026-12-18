# Repository instructions

## At the start of each session

1. Run `git fetch origin` to refresh the remote-tracking branches.
2. Run `git rev-list --left-right --count main...origin/main` to check local
   `main`, regardless of the branch currently checked out. The first count
   is commits only on local `main`. The second is commits only on
   `origin/main`. Two zeroes mean the branches match.
3. Report if local `main` is ahead, behind, or diverged. If the fetch or
   comparison fails, report that you could not verify local `main` against
   `origin`.

## Git workflow

1. **Never push to a remote.** Do not run `git push`; the user handles all
   pushes manually.
2. **One issue per commit — always prompt to commit next.** After finishing
   work on an issue (and before starting another), always make committing the
   next step so a single commit/merge never covers more than one issue. Use a
   multiple-choice menu (`ask_question`) to ask whether to commit now (and what
   to do next) rather than making the user type out commit instructions.
3. **Write thorough, verbose git commit messages.** Include a clear subject
   line followed by a detailed body explaining *why* the change was made,
   *what* changed across key files/behaviors, any notable edge cases or
   trade-offs, and how it was verified (tests run).
