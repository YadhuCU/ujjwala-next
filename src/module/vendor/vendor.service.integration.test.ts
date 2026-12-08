import { describe, expect, it } from "vitest";
import { ProductType } from "@/generated/client";
import { prisma } from "@/lib/prisma";
import { makeProduct, makeUser, makeVendor } from "@/test/factories";
import * as VendorService from "./vendor.service";

describe("deleteVendor", () => {
  it("refuses while purchases reference the vendor", async () => {
    const vendor = await makeVendor();
    const user = await makeUser();

    await prisma.purchase.create({
      data: {
        vendorId: vendor.id,
        totalCost: 1000,
        purchaseDate: new Date("2026-08-14"),
        createdById: user.id,
      },
    });

    await expect(VendorService.deleteVendor(vendor.id)).rejects.toThrow(
      /purchases or stock batches/,
    );
  });

  it("refuses while stock batches reference the vendor", async () => {
    const vendor = await makeVendor();
    const product = await makeProduct(ProductType.DOMESTIC);

    await prisma.stock.create({
      data: {
        batchNo: "B-1",
        productId: product.id,
        quantity: 0,
        vendorId: vendor.id,
      },
    });

    await expect(VendorService.deleteVendor(vendor.id)).rejects.toThrow(
      /purchases or stock batches/,
    );
  });

  it("allows retiring a vendor with no history", async () => {
    const vendor = await makeVendor();

    const deleted = await VendorService.deleteVendor(vendor.id);
    expect(deleted.isDeleted).toBe(true);
  });

  it("frees a deleted vendor's name, so it can be added again", async () => {
    const vendor = await VendorService.createVendor({ name: "HPCL Kochi" });
    await VendorService.deleteVendor(vendor.id);

    const again = await VendorService.createVendor({ name: "HPCL Kochi" });
    expect(again.id).not.toBe(vendor.id);
  });
});

describe("vendor activity log", () => {
  it("records who created and edited a vendor, and what changed", async () => {
    const userId = (await makeUser("Office")).id;
    const vendor = await VendorService.createVendor({ name: "HPCL Kochi" }, userId);
    await VendorService.updateVendor(
      vendor.id,
      { name: "HPCL Kochi", phone: "9000000000" },
      userId,
    );

    const logs = await prisma.activityLog.findMany({
      where: { module: "VENDOR" },
      orderBy: { id: "asc" },
    });
    expect(logs.map((l) => l.action)).toEqual(["CREATE", "UPDATE"]);
    expect(logs[1]).toMatchObject({
      actorId: userId,
      actorName: "Office",
      entityId: vendor.id,
      reference: "HPCL Kochi",
    });
    expect(logs[1].summary).toBe("Phone — → 9000000000");
  });
});
