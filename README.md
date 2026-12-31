# @filefeed/react

A CSV and Excel importer for React. Your users upload a file, match its columns to your fields, fix what is wrong in a grid, and you receive clean, typed rows.

- **Reads real files.** `.csv`, `.tsv`, `.txt`, `.xlsx` and `.xls`, with the delimiter and text encoding detected for you.
- **Maps columns.** Headers are matched to your fields automatically. The user can change any of them.
- **Validates every row.** Types, required, unique, ranges, patterns, allowed values and your own rules.
- **Lets users fix errors.** Rows are edited in place. Nothing that fails validation reaches you unless you allow it.
- **Stays out of your way.** Runs in the browser, needs no account or API key, and its styles cannot leak into your page.

[Documentation](https://docs.filefeed.io/embedded-importers/react-sdk) · [Changelog](https://github.com/filefeed/filefeed-react/blob/main/CHANGELOG.md)

## Install

```bash
npm install @filefeed/react
```

Works with React 18 and 19. If you use TypeScript, version 5.0 or later. There is no stylesheet to import and no provider to add.

## In a modal

```tsx
import { FilefeedSheet, useFilefeed } from "@filefeed/react";

const contacts = {
  name: "Import contacts",
  slug: "contacts",
  fields: [
    { key: "name", label: "Full name", type: "string", required: true },
    { key: "email", label: "Email", type: "email", required: true, unique: true },
    { key: "signedUp", label: "Signed up", type: "date" },
    { key: "seats", label: "Seats", type: "number", validations: [{ type: "min", value: 1 }] },
    { key: "plan", label: "Plan", type: "enum", enum: ["Free", "Pro"] },
  ],
} as const;

export function ImportContacts() {
  const { openPortal } = useFilefeed();
  return (
    <>
      <button onClick={openPortal}>Import contacts</button>
      <FilefeedSheet
        config={contacts}
        onSubmit={async ({ rows }) => {
          // rows: { name: string; email: string; signedUp: string | null; seats: number | null; plan: string | null }[]
          const res = await fetch("/api/contacts/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(rows),
          });
          if (!res.ok) throw new Error("The contacts could not be saved. Please try again.");
        }}
      />
    </>
  );
}
```

`onSubmit` may return a promise. The importer waits for it, closes when it resolves, and if it rejects shows the message of your error and keeps the user's data.

If a page has more than one `FilefeedSheet`, wrap each one and its button in its own `<FilefeedProvider>`.

## Inside a page

```tsx
import { FilefeedWorkbook } from "@filefeed/react";
import type { CreateWorkbookConfig } from "@filefeed/react";

const config: CreateWorkbookConfig = {
  name: "Contacts",
  sheets: [
    {
      name: "Contacts",
      slug: "contacts",
      fields: [
        { key: "name", label: "Full name", type: "string", required: true },
        { key: "email", label: "Email", type: "email", required: true, unique: true },
      ],
    },
  ],
};

export function ContactsPage() {
  return (
    <FilefeedWorkbook
      config={config}
      events={{
        onWorkbookComplete: async (rows) => {
          await fetch("/api/contacts/import", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(rows.map((row) => row.data)),
          });
        },
      }}
    />
  );
}
```

## What you receive

Every row has every field of your config.

| Field type | Accepts | You get |
| --- | --- | --- |
| `string` | Any text | `string`, trimmed |
| `number` | `1,234.50`, `1.234,50`, `$1,200`, `(50)` | `number` |
| `boolean` | true/false, yes/no, y/n, 1/0 | `boolean` |
| `date` | ISO, `15/01/2024`, `Jan 15, 2024`, Excel dates | `string`, `yyyy-MM-dd` by default |
| `email` | An email address | `string` |
| `phone` | 7 to 15 digits, any punctuation | `string`, as written |
| `enum` | One of `enum`, upper or lower case | `string`, spelled as in `enum` |

A blank cell is `null`. A value that cannot be read is never guessed: it stays as it was in the file and the row is marked with an error.

## Options

`FilefeedSheet` takes these as the `processing` prop, `FilefeedWorkbook` as `config.processing`.

| Option | Default | |
| --- | --- | --- |
| `maxRows`, `maxFileSize` | none | Refuse larger files. The size is in bytes. Excel files are limited to 50 MB. |
| `chunkSize` | none | Deliver the rows in batches of this size. |
| `dateInputOrder` | detected | `"dmy"` or `"mdy"`, for dates such as `03/04/2024`. |
| `dateOutputFormat` | `"yyyy-MM-dd"` | |
| `skipRows` | none | Rows of the file to ignore, counted from 1. |
| `autoDetectMetadataRow` | `false` | Drop a last row that contains instructions instead of data. |
| `allowInvalidRows` | `false` | Let the user submit rows that still have errors. |
| `allowUnmappedRequired` | `false` | Let the user continue without a column for a required field. |

Custom transforms and rules, saved mappings, AI suggestions, theming and all events are covered in the [configuration guide](https://docs.filefeed.io/embedded-importers/configuration).

## Upgrading from 0.x

Version 1.0 changes some output on purpose. Read the [upgrade notes](https://github.com/filefeed/filefeed-react/blob/main/CHANGELOG.md#upgrading-from-0x) first.

## Development

```bash
npm install
npm test           # unit and component tests
npm run typecheck
npm run lint
npm run build      # writes dist/ and type-checks it the way a consumer would
npm run check      # all four, as the pull-request check runs them
```

## License

MIT. The bundle includes third-party code listed in [THIRD_PARTY_NOTICES.md](https://github.com/filefeed/filefeed-react/blob/main/THIRD_PARTY_NOTICES.md).
