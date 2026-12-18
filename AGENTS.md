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
