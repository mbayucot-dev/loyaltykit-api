import { rlsExtension } from "./rls.extension";

// Exercise the extension's $allOperations hook directly with a fake client/cls.
function invoke(clsValues: Record<string, unknown>, opResult = "OP") {
  const cls: any = { get: (k: string) => clsValues[k] };
  let txArgs: any = null;
  const client: any = {
    $transaction: (arr: any[]) => {
      txArgs = arr;
      return Promise.resolve(["cfg", opResult]);
    },
    $executeRaw: (...a: any[]) => ({ __setconfig: a }),
  };
  // Reconstruct the $allOperations hook the extension registers.
  const ext = rlsExtension(cls);
  // defineExtension returns a function; apply it to our client to capture the hook.
  const captured: any = {};
  client.$extends = (def: any) => {
    captured.def = def;
    return client;
  };
  ext(client);
  const hook = captured.def.query.$allModels.$allOperations;
  const query = jest.fn().mockReturnValue(opResult);
  return { run: () => hook({ args: {}, query }), query, getTxArgs: () => txArgs };
}

describe("rlsExtension", () => {
  it("wraps the op in a set_config transaction when a tenant is present", async () => {
    const h = invoke({ tenantId: "t1" });
    const result = await h.run();
    expect(result).toBe("OP");
    expect(h.getTxArgs()).toHaveLength(2); // [set_config, op]
  });

  it("skips wrapping when there is no tenant (returns the op directly)", async () => {
    const h = invoke({});
    expect(await h.run()).toBe("OP");
    expect(h.getTxArgs()).toBeNull();
  });

  it("skips wrapping when already inside a tenant transaction", async () => {
    const h = invoke({ tenantId: "t1", rlsInTx: true });
    expect(await h.run()).toBe("OP");
    expect(h.getTxArgs()).toBeNull();
  });
});
