# Changelog

This package follows [semantic versioning](https://semver.org).

## Unreleased

- **The user can choose the Excel sheet and the header row.** On by default, with no option: a line above the mapping table says what is used, and "Change" opens the file to pick another one. For example, in a file with a title in row 1 and the column names in row 3, the user clicks row 3. `onDataImported` then fires again, and its data now has `sheetName` and `headerRow`.
- **A template file on the first step.** `processing.templateDownload`, default `true`: the link "Download a template" gives the user an Excel file (`.xlsx`) with the column names the importer expects, which opens in separate columns whatever the list separator of the computer is. In the columns with text, `00051` typed by the user stays `00051`, as in the file with the rows with errors below. For example, `processing={{ templateDownload: false }}` hides the link. It is also hidden while `processing.skipRows` has a row number, because a row added to the template could be a skipped one.
- **Other names for a field.** `alternativeNames` on a field, default none: a column is matched with each of these names the same way as with the label. For example, `{ key: "dateOfBirth", label: "Date of birth", type: "date", alternativeNames: ["DOB", "Birth date"] }` takes the columns "DOB" and "birth_date". The names are also sent to `aiColumnSuggestEndpoint`. In development, the console warns when two fields share a name.
- **Find and replace in the review step.** On by default, with no option: "Find and replace" above the grid changes a value in every row at once, in all columns or in one, also in rows that the filter hides. For example, the user finds "N/A" in the column "Hire date", leaves "Replace with" empty, and 500 cells are cleared in one click.
- **Download the rows with errors.** On by default, with no option: "Download rows with errors" above the grid gives the user an Excel file (`.xlsx`) with those rows as they are in the grid, and the messages of each row in one more column, "Errors". It opens in separate columns whatever the list separator of the computer is, and every value is text, so `00042` and `2026-04-03` stay as they are. What the user types stays too: the columns of the types `string`, `email`, `phone` and `enum` have the format Text of Excel, so `00051` typed in a cell is not the number 51. Number, date and boolean columns do not have it, so there Excel reads a number or a date by the settings of the computer. Only a Windows line break inside a value comes back as `\n`, the one that Excel has. For example, the user downloads `people-errors.xlsx`, fixes 40 rows in a spreadsheet and imports that file, with no column to match by hand. Four things to know. Excel does not calculate a formula in a cell with the format Text, so a user who wants to fill such a column with one sets the format to General first. A table with more than a million cells, which is about 50,000 rows with 20 columns, is a CSV file, and so is one with more than 13 MB of text, one with a text that is too long for an Excel cell (32,767 characters), one that would be above the 50 MB that the importer reads, and one for which the code that writes Excel files does not load; the extension of `errorsFileName` always fits the file. A column named "Errors" is no longer matched automatically to a field with a near name, such as "Error", and is not sent to `aiColumnSuggestEndpoint`; the user can still choose a field for it, and a field named "Errors" still gets its column (the messages are then in "Errors 2"). And the file holds the values after the transforms, which run again when it comes back: a transform that is not safe to run twice, such as "times 100", changes them a second time.
- **The host app can change every text, and the format of numbers.** `texts` and `locale` on `FilefeedSheet`, `FilefeedWorkbook` and `ValueMappingStep`, default the English texts and `"en-US"`. For example, `<FilefeedSheet texts={{ dropTitle: "Datei hier ablegen", ruleRequired: "{label} fehlt" }} locale="de-DE" />` changes two texts and writes 1.234 for 1,234. A text can also be a function of the same names, for words that change with a number. `defaultTexts` holds every text with its name and its places, and the type is `FilefeedTexts`; what you leave out stays English. The messages of the rules in `ValidationError.message` change too, `ValidationError.code` does not, and a `message` that you wrote on a rule still wins. Keep a text that is a function outside your component, so that it is not a new one on every render. When `texts` changes, a message that is on a row already changes when the row is checked again, and an open notice keeps its words. Two texts are also data: `fileUnnamedColumn` is the name of a column with no header in `onDataImported` and for saved `pipelineMappings`, and a file of rows with errors comes back with no column to match only under the same `errorsFileHeader`. `ValueMappingStep` now writes its row counts in the format of `locale` and no longer in that of the browser.
- **A saved mapping for some of the fields no longer leaves the other columns unmapped.** Always on, with no option: the columns that saved `pipelineMappings` do not name are matched automatically with the fields that are still without a column, as in a file with no saved mapping. For example, with only `Full Name` saved for the field `name`, a file with the columns `Full Name,Email,Phone` now comes in with all three matched. Before, `email` and `phone` were `null` in every row. What the saved mapping names stays as it is, and `aiColumnSuggestEndpoint` is still not asked when a saved mapping fits the file. When the config changes after the user or the AI changed a match in the open file, the saved mapping is used alone, as before. One thing to check: when you save only the columns that have a field, a column that the user took out is matched again in the next file if its header fits a field. To keep it out, save it with an empty target, `{ source: "Phone", target: "" }`. For that, `onMappingChanged` now gives every column of the file on each change, with `null` for one that has no field. Before, a column that the user took out was missing from the next change on.

### Fixed

- The template and the file with the rows with errors come back with every column on its own field, also when two fields share a name. For example, with the fields `{ key: "email", label: "Login" }` and `{ key: "mail2", label: "Email" }`, the importer writes `mail2` as the column "Email", and now reads a column "Email" into `mail2`, in any file. Before, it went to `email`, the first of the two in the config.
- A date typed into a review cell in another format than the grid shows is read in the order of its column. In a column with `12/25/2026`, `03/04/2026` typed by hand is now March 4. Before, it became April 3.
- A good CSV file above 1 MB is no longer refused for "a stray or unclosed quote". It happened to some files with Windows line ends and quotes around the last cell of a row, depending on where the importer cut the file to read it in parts. In a file with a real stray quote, the row number in the message is now right in that case too.
- A CSV file with Windows line ends is no longer read with the wrong line end when its first 1 MB ends inside one. It was rare: most files were read right, but one with an inch mark in the header, such as `Width 5"`, could get values with quote marks around them.
- A CSV file with two kinds of line end gives its rows. A script can write a header with a Windows line end above rows with Unix ones, as in `a,b\r\n1,2\n3,4\n`: all rows then became one, with no error. Now both line ends end a row in the same file, and a quoted cell keeps its line breaks as they are. One thing to know: in a file with Windows line ends, a single `\n` in a cell without quotes now ends the row too. Before, it stayed in the cell.
- The importer finds the right delimiter of a CSV file more often when quoted cells hold another one. A comma file with the header `Name,"Tags (a; b; c)"` and the row `Ann,"x; y; z"` was read with semicolons, so no column was matched, and one with `Name,"Yes|No|"` was refused for "a stray or unclosed quote". A file with semicolons, tabs or pipes, and quoted cells that begin and end with a comma, could be refused in the same way.
- A CSV file is read right more often when its text has semicolons, tabs or pipes and no quotes around it. When two delimiters split the rows equally well, the importer now takes the one whose header has more names that it knows: labels, keys, `alternativeNames` and the sources of `pipelineMappings`. For example, with the fields "Name" and "Tags (a; b; c)", a file with the header `Name,Tags (a; b; c)` and the row `Ann,x; y; z` now has two columns. Before, it was split at the semicolons, and no column was matched. When the names do not decide, the file is read as before.
- A saved mapping that arrives while `aiColumnSuggestEndpoint` is asked is no longer changed by the reply. For example, the user drops a file, your app then sets `pipelineMappings` with `Full Name` for the field `name`, and the reply gives `name` to the column "Phone 1": `Full Name` keeps `name`. The request now ends at that moment, `onAiMappingStateChange` gives `false`, and the user can continue at once. One thing to know: when your app puts each `onMappingChanged` back into `pipelineMappings`, a change by the user while the request runs also ends it. This holds for any change of the config after the user changed a match, also when your app saves late and the first save that arrives has no field in it. Before, a reply between two such saves could bring a cleared column back.
- A file stays without a match after the user clears its last column. When the app saved each `onMappingChanged` in `pipelineMappings`, the saved mapping was then empty, and every column was matched automatically again. `aiColumnSuggestEndpoint` is also not asked about a file any more once the user changed a match in it.
- Clearing a column that a saved mapping gives to two fields clears both. Before, the second field kept the column, although `onMappingChanged` gave `null` for it.

## 1.0.0

The first stable release. The data you receive is now predictable, the importer no longer affects the page around it, and every step was rebuilt and tested.

### Upgrading from 0.x

Check these before you upgrade. They change what your code receives.

- **Rows with errors can no longer be submitted by default.** The user has to fix or delete them. To get the old behavior set `processing.allowInvalidRows: true` and check `row.isValid`.
- **Dates are `yyyy-MM-dd` strings.** Before, you received a full timestamp such as `2024-01-15T00:00:00.000Z`. Use `processing.dateOutputFormat` or a field's `format.output` for another format.
- **Blank cells are `null`,** and every row has every field, including fields the file had no column for. Before, they could be `""`, `undefined` or missing.
- **Values that cannot be read are kept and reported.** A boolean such as "maybe" used to become `false`. It now stays "maybe" and the row has an error.
- **`FilefeedSheet.onSubmit` is called once with all rows** unless you set `processing.chunkSize`. Before, it was called for every 2,000 rows.
- **`onRecordHook` errors are shown to the user** and stop the submit instead of being ignored.
- **TypeScript 5.0 or later** is needed for the types. Optional fields are typed `T | null`.
- **Styles are isolated.** CSS that changed parts of the importer may no longer apply. Use the `--ff-*` CSS variables to change its colors.
- **You no longer install the importer's dependencies yourself.** Remove these if your own code does not use them: `@mantine/core`, `@tabler/icons-react`, `jschardet`, `papaparse`, `xlsx`, `zustand`.

### Added

- `.tsv` and `.txt` files.
- The `enum` field type, with suggestions for values that are not allowed.
- `FilefeedSheet` accepts `processing`, `transformRegistry`, `validationRegistry`, `events` and saved `pipelineMappings`.
- `onSubmit` and `onWorkbookComplete` can return a promise. If it rejects, the user sees why and keeps their data.
- After a failed batch, submitting again continues from that batch.
- `aiColumnSuggestEndpoint` and `aiSuggestEndpoint`, to add your own AI suggestions for columns and values.
- `processing` options `dateInputOrder`, `dateOutputFormat`, `skipRows`, `autoDetectMetadataRow`, `allowInvalidRows` and `allowUnmappedRequired`.
- `format` on number and date fields, and `description` shown in the mapping step.
- Pasting a block of cells from a spreadsheet into manual entry.
- `code` on every validation error, and `hasData()` on the workbook ref.
- Dark theme on every step, layouts for phones, keyboard and screen reader support.

### Fixed

- Styles, colors and the color scheme no longer leak into the host page, including pages that use another version of Mantine.
- Text in UTF-8, UTF-16, Windows-1250 and Windows-1252 files is read correctly.
- The delimiter of small two-column files is detected.
- Dates in Excel files are read whatever field they are mapped to, including files made with the 1904 date system. IDs formatted as `00042` keep their zeros.
- Columns with a repeated or missing header are kept.
- Day and month are read in the same order for a whole column.
- `unique`, `min`, `max` and custom rules are checked again after every edit.
- Files with 100,000 rows can be scrolled and edited without freezing the page.
- Works in React Strict Mode, React 19 and with server rendering.
- No known vulnerabilities in the dependencies. The Excel reader is only downloaded when a user picks an Excel file.
