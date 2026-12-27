# Log format

One file per module, `Mxx.md`. `kit.mjs` creates it and adds time-stamped lines. You add these sections. The gate refuses to run while one is empty.

```
## Built
What exists now, by file. Three to eight lines.

## Decisions
Choices made here, and the pattern used where, if any. Bigger ones also go in docs/DECISIONS.md.

## Audit
- [x] checked, found, changed

## Known gaps
What is not handled. "None known" plus what was not tested.

## Next tab needs to know
Function names, gotchas, anything that would cost the next tab ten minutes to rediscover.

## AI usage
What the AI wrote and what the author changed or decided. This feeds the README.
```

Keep it under 60 lines. The next tab pays for every word.
