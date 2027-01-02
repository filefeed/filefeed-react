import React, { createRef, StrictMode, useState } from "react";
import { describe, it, expect, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import FilefeedWorkbook from "./FilefeedWorkbook";
import type { CreateWorkbookConfig, FieldConfig, FieldMapping, FilefeedEvents, FilefeedWorkbookRef, ProcessingOptions } from "../types";

const FIELDS: FieldConfig[] = [
  { key: "name", label: "Name", type: "string", required: true },
  { key: "email", label: "Email", type: "email", unique: true },
  { key: "status", label: "Status", type: "enum", enum: ["Active", "Inactive"] },
];
const config = (processing: ProcessingOptions = {}, rest: Partial<CreateWorkbookConfig> = {}): CreateWorkbookConfig => ({
  name: "People",
  sheets: [{ name: "People", slug: "people", fields: FIELDS }],
  processing,
  ...rest,
});
const GOOD = "Name,Email,Status\nAnn,ann@x.com,Active\nBob,bob@x.com,Inactive\nCid,cid@x.com,Active\n";
const BAD = "Name,Email,Status\nAnn,ann@x.com,Active\n,bob@x.com,actve\nCid,nope,Active\n";

function drop(text: string, name = "people.csv") {
  fireEvent.drop(screen.getByLabelText("File drop zone"), { dataTransfer: { files: [new File([text], name)] } });
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const enabled = (name: string | RegExp) =>
  waitFor(() => {
    const b = button(name) as HTMLButtonElement;
    expect(b.disabled).toBe(false);
    return b;
  });
const user = () => userEvent.setup({ delay: null });

async function toReview(text: string) {
  drop(text);
  fireEvent.click(await enabled(/continue/i));
  await screen.findByText("Review and fix");
}
const setup = (events: FilefeedEvents = {}, c = config()) => render(<FilefeedWorkbook config={c} events={events} />);
const data = (mock: ReturnType<typeof vi.fn>, call = 0) => mock.mock.calls[call][0].map((r: { data: unknown }) => r.data);

describe("FilefeedWorkbook", () => {
  it("imports, maps, reviews and submits a file", async () => {
    const onWorkbookComplete = vi.fn();
    const steps: string[] = [];
    const order: string[] = [];
    setup({
      onWorkbookComplete: (rows) => { order.push("complete"); onWorkbookComplete(rows); },
      onStepChange: (s) => steps.push(s),
      onSubmitStart: () => order.push("start"),
      onSubmitComplete: () => order.push("end"),
      onValidationComplete: (e) => order.push(`validated ${e.length}`),
    });
    await toReview(GOOD);
    fireEvent.click(await enabled("Submit 3 rows"));
    await screen.findByText("3 rows submitted.");
    expect(data(onWorkbookComplete)[1]).toEqual({ name: "Bob", email: "bob@x.com", status: "Inactive" });
    expect(order).toEqual(["validated 0", "start", "complete", "end"]);
    expect(steps).toEqual(["import", "mapping", "review", "import"]);
  });

  it("works in Strict Mode", async () => {
    const onWorkbookComplete = vi.fn();
    render(<StrictMode><FilefeedWorkbook config={config()} events={{ onWorkbookComplete }} /></StrictMode>);
    await toReview(GOOD);
    fireEvent.click(await enabled("Submit 3 rows"));
    await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalledTimes(1));
  });

  it("blocks submit until rows with errors are fixed or deleted", async () => {
    const onWorkbookComplete = vi.fn();
    setup({ onWorkbookComplete });
    await toReview(BAD);
    expect((button("Submit 3 rows") as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/2 rows have errors/)).toBeTruthy();
    fireEvent.click(button("Delete 2 rows with errors"));
    fireEvent.click(await enabled("Submit 1 row"));
    await waitFor(() => expect(data(onWorkbookComplete)).toEqual([{ name: "Ann", email: "ann@x.com", status: "Active" }]));
  });

  it("lets errors through when allowInvalidRows is set", async () => {
    const onWorkbookComplete = vi.fn();
    setup({ onWorkbookComplete }, config({ allowInvalidRows: true }));
    await toReview(BAD);
    fireEvent.click(await enabled("Submit 3 rows"));
    await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalled());
    expect(onWorkbookComplete.mock.calls[0][0].map((r: { isValid: boolean }) => r.isValid)).toEqual([true, false, false]);
  });

  it("applies suggested values in one click", async () => {
    const onWorkbookComplete = vi.fn();
    setup({ onWorkbookComplete });
    await toReview("Name,Email,Status\nAnn,a@x.com,Inactve\nBob,b@x.com,Inactiv\nCid,c@x.com,ACTIVE\n");
    fireEvent.click(await enabled(/^Apply 2 suggestions$/));
    fireEvent.click(await enabled("Submit 3 rows"));
    await waitFor(() => expect(data(onWorkbookComplete).map((r: { status: string }) => r.status)).toEqual(["Inactive", "Inactive", "Active"]));
  });

  it("keeps the data and says why when submitting fails", async () => {
    const onError = vi.fn();
    const onWorkbookComplete = vi.fn().mockRejectedValueOnce(new Error("Server is down.")).mockResolvedValueOnce(undefined);
    setup({ onError, onWorkbookComplete });
    await toReview(GOOD);
    fireEvent.click(await enabled("Submit 3 rows"));
    await screen.findByText("Server is down.");
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ type: "submit", message: "Server is down." }));
    fireEvent.click(await enabled("Submit 3 rows"));
    await screen.findByText("3 rows submitted.");
  });

  it("does not submit twice while the first submit is running", async () => {
    let finish = () => {};
    const onWorkbookComplete = vi.fn(() => new Promise<void>((r) => { finish = r; }));
    setup({ onWorkbookComplete });
    await toReview(GOOD);
    const submit = await enabled("Submit 3 rows");
    fireEvent.click(submit);
    fireEvent.click(submit);
    expect(onWorkbookComplete).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    await screen.findByText("3 rows submitted.");
  });

  it("sends batches, retries once and continues where it stopped", async () => {
    let broken = true;
    const sent: number[] = [];
    const onSubmitChunk = vi.fn(async ({ chunkIndex }: { chunkIndex: number }) => {
      if (chunkIndex === 1 && broken) throw new Error("Timeout.");
      sent.push(chunkIndex);
    });
    setup({ onSubmitChunk }, config({ chunkSize: 1 }));
    await toReview(GOOD);
    fireEvent.click(await enabled("Submit 3 rows"));
    await screen.findByText("Timeout. 1 of 3 parts were sent. Submit again to continue.");
    expect(onSubmitChunk).toHaveBeenCalledTimes(3);
    broken = false;
    fireEvent.click(await enabled("Submit 3 rows"));
    await screen.findByText("3 rows submitted.");
    expect(sent).toEqual([0, 1, 2]);
  });

  it("explains files it cannot use and still accepts the next one", async () => {
    const onError = vi.fn();
    setup({ onError }, config({ maxRows: 3, maxFileSize: 1000 }));
    drop("x", "photo.png");
    await screen.findByText(/"photo.png" is not a supported file/);
    drop("");
    await screen.findByText("The file is empty.");
    drop("x".repeat(1001));
    await screen.findByText(/The limit is/);
    expect(onError).toHaveBeenCalledTimes(3);
    drop(GOOD);
    await enabled(/continue/i);
    expect(screen.queryByText(/The limit is/)).toBeNull();
  });

  it("requires required fields to be mapped unless told otherwise", async () => {
    const file = "Mail,Status\na@x.com,Active\n";
    const { unmount } = setup();
    drop(file);
    await waitFor(() => expect((button(/continue/i) as HTMLButtonElement).disabled).toBe(true));
    unmount();
    setup({}, config({ allowUnmappedRequired: true }));
    drop(file);
    await enabled(/continue/i);
  });

  it("does not lose the import when the host passes a new but equal config", async () => {
    const { rerender } = render(<FilefeedWorkbook config={config()} />);
    await toReview(GOOD);
    rerender(<FilefeedWorkbook config={config()} />);
    expect(screen.getByText("Review and fix")).toBeTruthy();
    expect(button("Submit 3 rows")).toBeTruthy();
  });

  it("restores a saved mapping", async () => {
    const onWorkbookComplete = vi.fn();
    const pipelineMappings = { fieldMappings: [{ source: "X1", target: "name", transform: "toUpperCase" }, { source: "X2", target: "email" }] };
    const c = config();
    c.sheets[0] = { ...c.sheets[0], pipelineMappings };
    setup({ onWorkbookComplete }, c);
    await toReview("X1,X2\nann,a@x.com\n");
    fireEvent.click(await enabled("Submit 1 row"));
    await waitFor(() => expect(data(onWorkbookComplete)).toEqual([{ name: "ANN", email: "a@x.com", status: null }]));
  });

  describe("a column that the user clears", () => {
    const fields: FieldConfig[] = ["Name", "Email", "Phone"].map((label) => ({ key: label.toLowerCase(), label, type: "string" }));
    const CSV = "Full Name,Email,Phone\nAnn,a@x.com,1\n";
    const FULL_NAME = { source: "Full Name", target: "name" };
    type Mapping = Record<string, string | null>;
    interface HostProps {
      /** What the host app makes of the mapping. */
      entries: (m: Mapping) => FieldMapping[];
      events: FilefeedEvents;
      start?: FieldMapping[];
      /** Runs the saves. */
      save?: (run: () => void) => void;
      /** The host app gives no saved mapping at all when there is no entry. */
      dropsEmpty?: boolean;
      rest?: Partial<CreateWorkbookConfig>;
    }
    /** A host app that saves each change of the user. */
    function Host({ entries, events, start = [FULL_NAME], save = (run) => run(), dropsEmpty, rest }: HostProps) {
      const [saved, setSaved] = useState(start);
      const onMappingChanged = (m: Mapping) => {
        events.onMappingChanged?.(m);
        save(() => setSaved(entries(m)));
      };
      const pipelineMappings = dropsEmpty && !saved.length ? undefined : { fieldMappings: saved };
      const sheets = [{ name: "People", slug: "people", fields, pipelineMappings }];
      return <FilefeedWorkbook config={{ name: "People", sheets, ...rest }} events={{ ...events, onMappingChanged }} />;
    }
    const withField = (m: Mapping) => Object.entries(m).flatMap(([source, target]) => (target ? [{ source, target }] : []));
    const withEvery = (m: Mapping) => Object.entries(m).map(([source, target]) => ({ source, target: target ?? "" }));

    it.each([["only the columns with a field", withField], ["every column", withEvery]])(
      "stays cleared when the host app saves each change, %s",
      async (_, entries) => {
        const onMappingChanged = vi.fn();
        const onWorkbookComplete = vi.fn();
        render(<Host entries={entries} events={{ onMappingChanged, onWorkbookComplete }} />);
        drop(CSV);
        await screen.findByText("Mapped 3 of 3 fields");
        const u = user();
        await u.click(screen.getByLabelText("Clear mapping for Phone"));
        await screen.findByText("Mapped 2 of 3 fields");
        fireEvent.click(await enabled(/continue/i));
        fireEvent.click(await enabled("Submit 1 row"));
        await waitFor(() => expect(data(onWorkbookComplete)).toEqual([{ name: "Ann", email: "a@x.com", phone: null }]));
        expect(onMappingChanged.mock.calls).toEqual([[{ "Full Name": "name", Email: "email", Phone: null }]]);
      }
    );

    const email = { source: "Email", target: "email" };
    const phone = { source: "Phone", target: "phone" };
    it.each<[string, FieldMapping[], string[], Record<string, string | null>]>([
      ["next to a saved field that is gone", [FULL_NAME, email, phone, { source: "Fax", target: "gone" }], ["Phone"], { email: "a@x.com", phone: null }],
      ["when it fills two fields", [FULL_NAME, email, { source: "Email", target: "phone" }], ["Email"], { email: null, phone: null }],
      ["with a second one before the host app saved the first", [FULL_NAME, email, phone], ["Phone", "Email"], { email: null, phone: null }],
    ])("stays cleared %s", async (_, start, columns, expected) => {
      const onWorkbookComplete = vi.fn();
      const saves: (() => void)[] = [];
      render(<Host entries={withField} events={{ onWorkbookComplete }} start={start} save={(run) => saves.push(run)} />);
      drop("Full Name,Email,Phone,Fax\nAnn,a@x.com,1,2\n");
      const u = user();
      for (const column of columns) await u.click(await screen.findByLabelText(`Clear mapping for ${column}`));
      expect(saves).toHaveLength(columns.length);
      for (const run of saves) act(run);
      fireEvent.click(await enabled(/continue/i));
      fireEvent.click(await enabled("Submit 1 row"));
      await waitFor(() => expect(data(onWorkbookComplete)).toEqual([{ name: "Ann", ...expected }]));
    });

    /** An automatic match that is still to come would be done after this. */
    const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));

    it.each<[string, Omit<HostProps, "events">]>([
      ["only the columns with a field", { entries: withField }],
      ["only the columns with a field, or nothing", { entries: withField, dropsEmpty: true }],
      ["every column", { entries: withEvery }],
      ["in a file that came with no saved mapping", { entries: withField, start: [], dropsEmpty: true }],
    ])("stays cleared when it is the last one, and the host app saves %s", async (_, host) => {
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue({ ok: true, json: async () => ({ mappings: [] }) } as Response);
      const onWorkbookComplete = vi.fn();
      render(<Host {...host} events={{ onWorkbookComplete }} rest={{ aiColumnSuggestEndpoint: "/ai" }} />);
      drop("Full Name,Email,Phone,Fax\nAnn,a@x.com,1,2\n");
      await enabled(/continue/i);
      const u = user();
      const columns = host.start ? ["Phone", "Email"] : ["Phone", "Email", "Full Name"];
      for (const column of columns) await u.click(screen.getByLabelText(`Clear mapping for ${column}`));
      await settle();
      expect(screen.getByText("Mapped 0 of 3 fields")).toBeTruthy();
      // The AI is not asked for other fields either.
      expect(fetchMock).toHaveBeenCalledTimes(host.start ? 1 : 0);
    });

    it("stays cleared when it is the last one, and the host app saves late", async () => {
      const saves: (() => void)[] = [];
      render(<Host entries={withField} events={{}} save={(run) => saves.push(run)} />);
      drop(CSV);
      const u = user();
      for (const column of ["Phone", "Email", "Full Name"]) await u.click(await screen.findByLabelText(`Clear mapping for ${column}`));
      for (const run of saves) act(run);
      await settle();
      expect(screen.getByText("Mapped 0 of 3 fields")).toBeTruthy();
    });

    it("stays cleared when it is the only one and filled two fields", async () => {
      const start = [{ source: "Mail", target: "email" }, { source: "Mail", target: "phone" }, { source: "Name", target: "" }];
      render(<Host entries={withField} events={{}} start={start} />);
      drop("Name,Mail\nAnn,a@x.com\n");
      await user().click(await screen.findByLabelText("Clear mapping for Mail"));
      await settle();
      expect(screen.getByText("Mapped 0 of 3 fields")).toBeTruthy();
    });

    it("ends the AI request when the host app saves it, and keeps what the user sees", async () => {
      let answer!: (r: Response) => void;
      vi.spyOn(globalThis, "fetch").mockReturnValue(new Promise((r) => (answer = r)));
      const onWorkbookComplete = vi.fn();
      render(<Host entries={withField} events={{ onWorkbookComplete }} start={[]} rest={{ aiColumnSuggestEndpoint: "/ai" }} />);
      drop("Name,Email,Phone\nAnn,a@x.com,1\n");
      await user().click(await screen.findByLabelText("Clear mapping for Phone"));
      await act(async () =>
        answer({ ok: true, json: async () => ({ mappings: [{ source: "Email", target: "phone", confidence: 0.95 }] }) } as Response)
      );
      fireEvent.click(await enabled(/continue/i));
      fireEvent.click(await enabled("Submit 1 row"));
      await waitFor(() => expect(data(onWorkbookComplete)).toEqual([{ name: "Ann", email: "a@x.com", phone: null }]));
    });

    it("is in every later onMappingChanged, and so is one that the saved mapping keeps out", async () => {
      const onMappingChanged = vi.fn();
      const c = config();
      c.sheets[0] = { ...c.sheets[0], fields, pipelineMappings: { fieldMappings: [FULL_NAME, { source: "Phone", target: "" }] } };
      setup({ onMappingChanged }, c);
      drop(CSV);
      await screen.findByText("Mapped 2 of 3 fields");
      const u = user();
      await u.click(screen.getByLabelText("Clear mapping for Email"));
      await screen.findByText("Mapped 1 of 3 fields");
      await u.click(screen.getByLabelText("Clear mapping for Full Name"));
      await screen.findByText("Mapped 0 of 3 fields");
      expect(onMappingChanged.mock.calls).toEqual([
        [{ "Full Name": "name", Email: null, Phone: null }],
        [{ "Full Name": null, Email: null, Phone: null }],
      ]);
    });
  });

  it("resets through the ref", async () => {
    const ref = createRef<FilefeedWorkbookRef>();
    const onReset = vi.fn();
    render(<FilefeedWorkbook ref={ref} config={config()} events={{ onReset }} />);
    expect(ref.current!.hasData()).toBe(false);
    await toReview(GOOD);
    expect(ref.current!.hasData()).toBe(true);
    act(() => ref.current!.reset());
    expect(screen.getByText("Drop your file here")).toBeTruthy();
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(ref.current!.hasData()).toBe(false);
  });

  it("keeps two importers on one page apart", async () => {
    render(<><FilefeedWorkbook config={config()} /><FilefeedWorkbook config={config()} /></>);
    const zones = screen.getAllByLabelText("File drop zone");
    fireEvent.drop(zones[0], { dataTransfer: { files: [new File([GOOD], "a.csv")] } });
    await enabled(/continue/i);
    expect(screen.getAllByLabelText("File drop zone")).toHaveLength(1);
  });

  describe("AI", () => {
    const reply = (body: unknown) => ({ ok: true, json: async () => body }) as Response;

    it("fills columns the local matching missed", async () => {
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        reply({ mappings: [{ source: "Qx", target: "name", confidence: 0.95 }] })
      );
      const states: boolean[] = [];
      const onWorkbookComplete = vi.fn();
      setup({ onAiMappingStateChange: (p) => states.push(p), onWorkbookComplete }, config({}, { aiColumnSuggestEndpoint: "/ai" }));
      await toReview("Qx,Email\nAnn,a@x.com\n");
      const body = JSON.parse(String(fetchMock.mock.calls[0][1]!.body));
      expect(body).toMatchObject({ headers: ["Qx", "Email"], localMappings: { Email: "email" }, samples: { Qx: ["Ann"] } });
      expect(states).toEqual([true, false]);
      fireEvent.click(await enabled("Submit 1 row"));
      await waitFor(() => expect(data(onWorkbookComplete)[0].name).toBe("Ann"));
    });

    it("sends the other names of the fields that have them, and nothing else new", async () => {
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply({ mappings: [] }));
      const fields: FieldConfig[] = [{ ...FIELDS[0], alternativeNames: ["Full name"] }, { ...FIELDS[1], alternativeNames: [] }, FIELDS[2]];
      setup({}, config({}, { sheets: [{ name: "People", slug: "people", fields }], aiColumnSuggestEndpoint: "/ai" }));
      await toReview("full_name\nAnn\n");
      expect(JSON.parse(String(fetchMock.mock.calls[0][1]!.body))).toEqual({
        headers: ["full_name"],
        fields: [
          { key: "name", label: "Name", type: "string", required: true, alternativeNames: ["Full name"] },
          { key: "email", label: "Email", type: "email" },
          { key: "status", label: "Status", type: "enum", enum: ["Active", "Inactive"] },
        ],
        localMappings: { full_name: "name" },
        samples: { full_name: ["Ann"] },
      });
    });

    it("carries on without it when the endpoint fails", async () => {
      vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
      vi.spyOn(console, "warn").mockImplementation(() => {});
      setup({}, config({}, { aiColumnSuggestEndpoint: "/ai", aiSuggestEndpoint: "/ai" }));
      await toReview(BAD);
      expect(button("Submit 3 rows")).toBeTruthy();
    });

    describe("with a saved mapping that arrives while the request runs", () => {
      const fields: FieldConfig[] = ["Name", "Phone"].map((label) => ({ key: label.toLowerCase(), label, type: "string" }));
      const withSaved = (fieldMappings?: FieldMapping[]) =>
        config({}, {
          sheets: [{ name: "People", slug: "people", fields, ...(fieldMappings && { pipelineMappings: { fieldMappings } }) }],
          aiColumnSuggestEndpoint: "/ai",
        });
      const SAVED = [{ source: "Full Name", target: "name" }];
      const CSV = "Full Name,Phone 1\nAnn,1\n";

      async function startRequest() {
        let answer!: (r: Response) => void;
        const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise((r) => (answer = r)));
        const states: boolean[] = [];
        const onMappingChanged = vi.fn();
        const onWorkbookComplete = vi.fn();
        const events: FilefeedEvents = { onAiMappingStateChange: (p) => states.push(p), onMappingChanged, onWorkbookComplete };
        return {
          fetchMock, states, onMappingChanged, onWorkbookComplete, events,
          answer: () => answer(reply({ mappings: [{ source: "Phone 1", target: "name", confidence: 0.95 }] })),
        };
      }
      const submitted = async (onWorkbookComplete: ReturnType<typeof vi.fn>) => {
        fireEvent.click(await enabled(/continue/i));
        fireEvent.click(await enabled("Submit 1 row"));
        await waitFor(() => expect(onWorkbookComplete).toHaveBeenCalled());
        return data(onWorkbookComplete);
      };

      it("keeps the saved mapping, and does not wait for the reply", async () => {
        const { fetchMock, states, onMappingChanged, onWorkbookComplete, events, answer } = await startRequest();
        const { rerender } = setup(events, withSaved());
        drop(CSV);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        rerender(<FilefeedWorkbook config={withSaved(SAVED)} events={events} />);
        const beforeReply = [...states];
        await act(async () => answer());
        expect(await submitted(onWorkbookComplete)).toEqual([{ name: "Ann", phone: "1" }]);
        expect(onMappingChanged).not.toHaveBeenCalled();
        expect(beforeReply).toEqual([true, false]);
        expect(states).toEqual([true, false]);
      });

      it("goes on with one that is for another file", async () => {
        const { fetchMock, onWorkbookComplete, events, answer } = await startRequest();
        const { rerender } = setup(events, withSaved());
        drop(CSV);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        rerender(<FilefeedWorkbook config={withSaved([{ source: "Nombre", target: "name" }])} events={events} />);
        await act(async () => answer());
        expect(await submitted(onWorkbookComplete)).toEqual([{ name: "1", phone: null }]);
      });

      it.each<[string, FieldMapping[] | undefined, number]>([
        ["came while the request ran", undefined, 1],
        ["was there before the file", SAVED, 0],
      ])("does not ask after a change of the user when a saved mapping that %s is gone", async (_, first, requests) => {
        const { fetchMock, states, onMappingChanged, events } = await startRequest();
        const { rerender } = setup(events, withSaved(first));
        drop(CSV);
        await user().click(await screen.findByLabelText("Clear mapping for Phone 1"));
        rerender(<FilefeedWorkbook config={withSaved([...SAVED])} events={events} />);
        rerender(<FilefeedWorkbook config={withSaved()} events={events} />);
        await screen.findByText(/^Mapped/);
        await act(() => new Promise<void>((r) => setTimeout(r, 20)));
        expect(fetchMock).toHaveBeenCalledTimes(requests);
        expect(states).toEqual(requests ? [true, false] : []);
        expect(onMappingChanged).toHaveBeenCalledTimes(1);
      });

      // The empty save fits no file, so the automatic match runs again.
      it.each([["during the automatic match", 0], ["after the automatic match", 20]])(
        "keeps what the user chose between two late saves of the host app, with a reply %s",
        async (_, wait) => {
          let answer!: (r: Response) => void;
          vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise((r) => (answer = r)));
          const states: boolean[] = [];
          const changes: Record<string, string | null>[] = [];
          const onWorkbookComplete = vi.fn();
          const events: FilefeedEvents = {
            onAiMappingStateChange: (p) => states.push(p),
            onMappingChanged: (m) => changes.push(m),
            onWorkbookComplete,
          };
          const { rerender } = setup(events, withSaved());
          const save = (m: Record<string, string | null>) => {
            const entries = Object.entries(m).flatMap(([source, target]) => (target ? [{ source, target }] : []));
            rerender(<FilefeedWorkbook config={withSaved(entries)} events={events} />);
          };
          drop("Name,X\nAnn,1\n");
          const u = user();
          await u.click(await screen.findByLabelText("Clear mapping for Name"));
          await u.click(screen.getByLabelText("Maps X to", { selector: "input" }));
          await u.click(await screen.findByRole("option", { name: /Phone/ }));
          const chosen = [{ Name: null, X: null }, { Name: null, X: "phone" }];
          expect(changes).toEqual(chosen);
          expect(states).toEqual([true]);

          save(changes[0]);
          if (wait) await act(() => new Promise<void>((r) => setTimeout(r, wait)));
          await act(async () => answer(reply({ mappings: [{ source: "X", target: "phone", confidence: 0.99 }] })));
          expect(changes).toEqual(chosen);
          expect(states).toEqual([true, false]);
          save(changes[1]);
          expect(await submitted(onWorkbookComplete)).toEqual([{ name: null, phone: "1" }]);
        }
      );

      it("asks about the next file after a change of the user in this one", async () => {
        const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(reply({ mappings: [] }));
        const ref = createRef<FilefeedWorkbookRef>();
        render(<FilefeedWorkbook ref={ref} config={withSaved()} />);
        drop(CSV);
        await user().click(await screen.findByLabelText("Clear mapping for Phone 1"));
        act(() => ref.current!.reset());
        drop(CSV);
        await screen.findByLabelText("Clear mapping for Phone 1");
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      });

      it("asks again when the saved mapping is gone and the user changed nothing", async () => {
        const { fetchMock, onWorkbookComplete, events, answer } = await startRequest();
        const { rerender } = setup(events, withSaved());
        drop(CSV);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
        rerender(<FilefeedWorkbook config={withSaved(SAVED)} events={events} />);
        rerender(<FilefeedWorkbook config={withSaved()} events={events} />);
        await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
        await act(async () => answer());
        expect(await submitted(onWorkbookComplete)).toEqual([{ name: "1", phone: null }]);
      });
    });

    it("offers suggested values in Strict Mode, and only allowed ones", async () => {
      vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
        if (init?.signal?.aborted) throw new Error("aborted");
        return reply({ results: [{ fieldKey: "status", mappings: [
          { source: "works here", target: "Active", confidence: 0.97 }, { source: "gone", target: "Left", confidence: 0.99 },
        ] }] });
      });
      render(<StrictMode><FilefeedWorkbook config={config({}, { aiSuggestEndpoint: "/ai" })} /></StrictMode>);
      await toReview("Name,Email,Status\nAnn,a@x.com,works here\nBob,b@x.com,gone\n");
      fireEvent.click(await enabled("Apply 1 suggestion"));
      expect(await screen.findByText(/1 value is not allowed/)).toBeTruthy();
    });
  });

  describe("manual entry", () => {
    const cell = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

    it("validates and submits typed rows with the same rules as a file", async () => {
      const onWorkbookComplete = vi.fn();
      setup({ onWorkbookComplete });
      const u = user();
      await u.click(button("Enter manually"));
      await u.type(cell("Email, row 1"), "ann@x.com");
      await u.click(cell("Email, row 2"));
      expect(cell("Name, row 1").getAttribute("aria-invalid")).toBe("true");
      expect((button("Submit 1 row") as HTMLButtonElement).disabled).toBe(true);
      await u.type(cell("Name, row 1"), " Ann ");
      await u.selectOptions(cell("Status, row 1"), "Active");
      await u.click(await enabled("Submit 1 row"));
      await waitFor(() => expect(data(onWorkbookComplete)).toEqual([{ name: "Ann", email: "ann@x.com", status: "Active" }]));
    });

    it("takes a block of cells copied from a spreadsheet", async () => {
      setup();
      fireEvent.click(button("Enter manually"));
      fireEvent.paste(cell("Name, row 1"), {
        clipboardData: { getData: () => "Ann\ta@x.com\tactive\r\nBob\tb@x.com\tInactive\r\nCid\ta@x.com\tActive\r\n" },
      });
      expect(cell("Status, row 1").value).toBe("Active");
      expect(cell("Name, row 3").value).toBe("Cid");
      expect(cell("Email, row 3").getAttribute("aria-invalid")).toBe("true");
    });

    it("adds rows as they are needed", async () => {
      setup();
      fireEvent.click(button("Enter manually"));
      const grid = screen.getByRole("table", { name: "Manual entry" });
      const before = within(grid).getAllByRole("row").length;
      fireEvent.change(cell(`Name, row ${before - 1}`), { target: { value: "x" } });
      expect(within(grid).getAllByRole("row").length).toBeGreaterThan(before);
    });
  });
});
