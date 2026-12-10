/** In-memory KV stand-in for tests. Not used in the Worker. */
export class MemoryKV {
  private readonly store = new Map<string, string>();

  async get(key: string, type?: "text" | "json"): Promise<string | unknown | null> {
    const value = this.store.get(key);
    if (value === undefined) return null;
    if (type === "json") return JSON.parse(value) as unknown;
    return value;
  }

  async put(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }

  async list(options: { prefix: string; cursor?: string }): Promise<{
    keys: { name: string }[];
    list_complete: boolean;
    cursor?: string;
  }> {
    const keys = [...this.store.keys()]
      .filter((name) => name.startsWith(options.prefix))
      .map((name) => ({ name }));
    return { keys, list_complete: true };
  }
}