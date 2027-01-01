import type { FieldConfig, PipelineMappings, ValidationRule } from "./index";

// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace Filefeed {
  // Not an alias of the exported FieldType: bundled into one file, it would refer to itself.
  export type FieldType = FieldConfig["type"];

  /** Same as FieldConfig, but `label` may be left out and defaults to `key`. */
  export type Field = Omit<FieldConfig, "label" | "enum" | "validations" | "alternativeNames"> & {
    label?: string;
    validations?: readonly ValidationRule[];
    enum?: readonly string[];
    alternativeNames?: readonly string[];
  };

  export type SheetConfig = {
    name: string;
    slug: string;
    fields: readonly Field[];
    mappingConfidenceThreshold?: number;
    pipelineMappings?: PipelineMappings;
  };

  export type RecordAPI = {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
    toObject: () => Record<string, unknown>;
  };

  type FieldsOf<S> = S extends { fields: readonly (infer A)[] }
    ? A
    : S extends { fields: (infer B)[] }
      ? B
      : never;
  type Primitive<T extends FieldType> = T extends "number" ? number : T extends "boolean" ? boolean : string;
  /** Blank cells are null, which a required field can never be. */
  type ValueOf<F> = F extends { type: infer T extends FieldType }
    ? F extends { required: true }
      ? Primitive<T>
      : Primitive<T> | null
    : never;

  export type RecordFor<S extends { fields: readonly { key: string; type: FieldType }[] }> = {
    [K in FieldsOf<S> as K["key"]]: ValueOf<K>;
  };

  export type RecordWithValuesFor<S extends { fields: readonly { key: string; type: FieldType }[] }> = {
    [K in FieldsOf<S> as K["key"]]: { value?: ValueOf<K> };
  };

  export type TypedRecordAPI<S extends { fields: readonly { key: string; type: FieldType }[] }> = {
    get: <K extends keyof RecordFor<S>>(key: K) => RecordFor<S>[K];
    set: <K extends keyof RecordFor<S>>(key: K, value: RecordFor<S>[K]) => void;
    toObject: () => RecordFor<S>;
  };

  export type SubmitHandler<S extends SheetConfig> = (args: {
    rows: RecordFor<S>[];
    slug: string;
    /** Position of this call, counted from 0. Always 0 unless `processing.chunkSize` is set. */
    chunkIndex: number;
    /** Always 1 unless `processing.chunkSize` is set. */
    totalChunks: number;
  }) => void | Promise<void>;
}
