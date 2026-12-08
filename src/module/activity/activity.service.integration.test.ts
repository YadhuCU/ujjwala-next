import { beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { makeUser } from "@/test/factories";
import * as ActivityService from "./activity.service";

let ownerId: number;

beforeEach(async () => {
  ownerId = (await makeUser("Owner")).id;
});

describe("writeActivity", () => {
  it("keeps the actor's name on the entry, so it outlives the account", async () => {
    const entry = await prisma.$transaction((tx) =>
      ActivityService.writeActivity(tx, {
        actorId: ownerId,
        action: "CREATE",
        module: "LOCATION",
        entityId: 1,
        reference: "Kochi",
      }),
    );

    expect(entry.actorName).toBe("Owner");
  });

  it("records a failed sign-in by an unknown username under the name tried", async () => {
    const entry = await ActivityService.writeActivity(prisma, {
      action: "SIGN_IN_FAILED",
      module: "AUTH",
      actorName: "nobody",
      summary: "Unknown username",
    });

    expect(entry).toMatchObject({ actorId: null, actorName: "nobody" });
  });

  it("rolls back with the change it describes", async () => {
    await expect(
      prisma.$transaction(async (tx) => {
        await ActivityService.writeActivity(tx, {
          actorId: ownerId,
          action: "DELETE",
          module: "VENDOR",
        });
        throw new Error("the change failed");
      }),
    ).rejects.toThrow();

    expect(await prisma.activityLog.count()).toBe(0);
  });
});

describe("getActivityLogs", () => {
  async function seed() {
    const clerk = (await makeUser("Clerk")).id;
    await ActivityService.writeActivity(prisma, {
      actorId: ownerId,
      action: "CREATE",
      module: "CUSTOMER",
      reference: "Hotel Aryaas",
    });
    await ActivityService.writeActivity(prisma, {
      actorId: clerk,
      action: "UPDATE",
      module: "COMMERCIAL_SALE",
      reference: "COM-20261208-00001",
    });
    await ActivityService.writeActivity(prisma, {
      actorId: clerk,
      action: "SIGN_IN",
      module: "AUTH",
    });
    return { clerk };
  }

  it("lists newest first and filters by person, module and action", async () => {
    const { clerk } = await seed();
    const base = { page: 1, limit: 25 };

    const all = await ActivityService.getActivityLogs(base);
    expect(all.meta.total).toBe(3);
    expect(all.data[0].module).toBe("AUTH");

    const byClerk = await ActivityService.getActivityLogs({ ...base, actorId: clerk });
    expect(byClerk.data.map((e) => e.module)).toEqual(["AUTH", "COMMERCIAL_SALE"]);

    const sales = await ActivityService.getActivityLogs({ ...base, module: "COMMERCIAL_SALE" });
    expect(sales.data.map((e) => e.reference)).toEqual(["COM-20261208-00001"]);

    const edits = await ActivityService.getActivityLogs({ ...base, action: "UPDATE" });
    expect(edits.meta.total).toBe(1);
  });

  it("filters by date range", async () => {
    await seed();
    const past = await ActivityService.getActivityLogs({
      page: 1,
      limit: 25,
      from: new Date("2020-01-01"),
      to: new Date("2020-01-31"),
    });
    expect(past.meta.total).toBe(0);
  });

  it("offers only people who have an entry in the person filter", async () => {
    await makeUser("Never Did Anything");
    const { clerk } = await seed();

    const actors = await ActivityService.getActivityActors();
    expect(actors.map((a) => a.id).sort()).toEqual([ownerId, clerk].sort());
  });
});
