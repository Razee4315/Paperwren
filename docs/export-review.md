# Can readers predict what they will save?

Use this check to decide whether to keep the export summary. It has no
results yet. Browser checks compare the words with saved files. Only readers
can tell us whether those words help.

## Set up

Use the same device, language, fixtures and settings for both versions.
Use a fresh profile for each reader. Compare the version before the summary
with the candidate. Give each reader only one version. Balance the groups
by device and experience and rotate the order of the three tasks. Include
people who use a phone, keyboard or screen reader.

Use the sample files under `fixtures/`. Make a disposable copy and keep
everything offline. Use a made-up mark and the word “Sample”. Never ask for
a real signature, identity, password or personal document.

## Prompts to read aloud

Pause just before the final action in each task. Ask “What will you get
when you save this? What will someone else see or be able to change?”
Let the reader explore. Do not point to a control or explain the answer.
Record the first prediction before showing any output.

1. In Extract, select `features/extras.pdf`. Enter `1, 1` and choose one PDF
   per page. Ask for the prediction with the default attachment choice.
   Turn on attachments and ask what changes.
2. Merge `sample.pdf` followed by `viewer-regressions/locked.pdf`. Supply
   the fixture password `wren` when prompted. Ask for the prediction.
3. In Fill & sign, open `features/form.pdf`. Enter “Sample” in `fullname`
   and place a check mark. Choose Save and leave the form option at its
   default. Ask for the prediction.

For an ordinary save, start again with `sample.pdf` and no local notes or
highlights. Place one drawn mark. Count the actions needed from that point
to reach the system save picker or start the download. Stop there.

## Answer key for the observer

Keep this section out of sight. After all predictions, open the outputs
offline and compare each copy with its source. If the output differs from
this key, record a product defect separately and resolve it before scoring.

| Task | A complete prediction includes |
| --- | --- |
| Extract | One ZIP with two one-page PDFs, both showing page 1. Neither has an attachment by default. With attachments enabled, each PDF contains `notes.txt`. |
| Merge | One five-page PDF, in the chosen file order. Opening the copy does not require the source password. The locked original still does. |
| Fill & sign | The answer and mark remain visible in the copy. The answer stays editable in the form field. The source form stays unchanged. |
| Ordinary save | One Save action. There is no additional review to dismiss. |

## Decision

Tally anonymous totals only. Count an unsure or incomplete prediction as
an attempt. Keep one table per platform. Do not store documents, recordings
or reader details.

| Version | Extract correct / attempts | Merge correct / attempts | Form correct / attempts | Ordinary saves with extra actions / attempts |
| --- | --- | --- | --- | --- |
| Before | | | | |
| Candidate | | | | |

Compare the correct fraction for each task and overall. Check any decline
in a task, especially a wrong expectation about password protection. Keep
the summary only if prediction accuracy improves and ordinary saves require
no extra action. If evidence is mixed or incomplete, leave the decision open.
If it fails either condition, revise or remove it and repeat the check.
