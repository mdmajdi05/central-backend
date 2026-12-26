import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import {
  buildPaginationMeta,
  decodeCursor,
  encodeCursor,
  parseSort,
  type PaginationMeta,
} from "@/lib/pagination";
import type { BrandPatchInput } from "@/schemas/brand";
import type { BulkActionInput } from "@/schemas/common";
import type { Prisma, Status } from "@/generated/prisma/client";
import { invalidateEntity, readCache, writeCache } from "@/lib/cache";

const BRAND_SORT_FIELDS = ["createdAt", "name"] as const;

export interface PublicBrand {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  status: Status;
  productCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminBrand extends PublicBrand {
  version: number;
  extra: Record<string, unknown> | null;
}

function toPublicBrand(row: {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  logoUrl: string | null;
  status: Status;
  createdAt: Date;
  updatedAt: Date;
  _count?: { products: number };
}): PublicBrand {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    logoUrl: row.logoUrl,
    status: row.status,
    productCount: row._count?.products ?? 0,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAdminBrand(
  row: Parameters<typeof toPublicBrand>[0] & {
    version: number;
    extra: Prisma.JsonValue | null;
  }
): AdminBrand {
  return {
    ...toPublicBrand(row),
    version: row.version,
    extra:
      row.extra && typeof row.extra === "object" && !Array.isArray(row.extra)
        ? (row.extra as Record<string, unknown>)
        : null,
  };
}

export interface ListBrandsParams {
  page: number;
  limit: number;
  sort?: string;
  q?: string;
  status?: Status;
  publicOnly?: boolean;
}

export async function listBrands(params: ListBrandsParams): Promise<{
  data: AdminBrand[] | PublicBrand[];
  pagination: PaginationMeta;
}> {
  const sort = parseSort(params.sort, BRAND_SORT_FIELDS, "createdAt", "desc");
  if (!sort) {
    throw new AppError(400, "BAD_REQUEST", "Invalid sort parameter");
  }

  const where: Prisma.BrandWhereInput = {};
  if (params.publicOnly) {
    where.status = "ACTIVE";
  } else if (params.status) {
    where.status = params.status;
  }

  if (params.q && params.q.trim()) {
    const q = params.q.trim();
    where.name = { contains: q, mode: "insensitive" };
  }

  const orderBy: Prisma.BrandOrderByWithRelationInput[] = [
    { [sort.field]: sort.direction },
    { id: sort.direction },
  ];

  const cacheScope = `list:${JSON.stringify(params)}`;
  if (params.publicOnly) {
    const cached = await readCache<{ data: PublicBrand[]; pagination: PaginationMeta }>("brands", cacheScope);
    if (cached) return cached;
  }

  const [total, rows] = await Promise.all([
    db.brand.count({ where }),
    db.brand.findMany({
      where,
      orderBy,
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      include: {
        _count: {
          select: { products: { where: { status: "ACTIVE" } } },
        },
      },
    }),
  ]);

  const result = {
    data: params.publicOnly ? rows.map(toPublicBrand) : rows.map(toAdminBrand),
    pagination: buildPaginationMeta(params.page, params.limit, total),
  };
  if (params.publicOnly) await writeCache("brands", cacheScope, result);
  return result;
}

export async function getBrandAdmin(id: string): Promise<AdminBrand> {
  const cached = await readCache<AdminBrand>("brands", `admin:${id}`);
  if (cached) return cached;

  const row = await db.brand.findUnique({
    where: { id },
    include: {
      _count: { select: { products: { where: { status: "ACTIVE" } } } },
    },
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Brand not found");

  const result = toAdminBrand(row);
  await writeCache("brands", `admin:${id}`, result);
  return result;
}

export async function getBrandPublic(idOrSlug: string): Promise<PublicBrand> {
  const scope = `public:${idOrSlug.toLowerCase()}`;
  const cached = await readCache<PublicBrand>("brands", scope);
  if (cached) return cached;

  const row = await db.brand.findFirst({
    where: {
      status: "ACTIVE",
      OR: [{ id: idOrSlug }, { slug: idOrSlug.toLowerCase() }],
    },
    include: {
      _count: { select: { products: { where: { status: "ACTIVE" } } } },
    },
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Brand not found");

  const result = toPublicBrand(row);
  await writeCache("brands", scope, result);
  return result;
}

export async function updateBrand(
  id: string,
  input: BrandPatchInput
): Promise<AdminBrand> {
  const { version, ...fields } = input;

  const result = await db.$transaction(async (tx) => {
    const existing = await tx.brand.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Brand not found");
    }

    if (existing.version !== version) {
      throw new AppError(
        409,
        "CONFLICT",
        "Record was modified by another request. Please reload and try again."
      );
    }

    if (fields.slug !== undefined && fields.slug !== existing.slug) {
      const clash = await tx.brand.findUnique({
        where: { slug: fields.slug },
        select: { id: true },
      });
      if (clash) {
        throw new AppError(
          409,
          "CONFLICT",
          "A brand with this slug already exists"
        );
      }
    }

    if (
      fields.name !== undefined &&
      fields.name.toLowerCase() !== existing.name.toLowerCase()
    ) {
      const nameClash = await tx.brand.findFirst({
        where: {
          name: { equals: fields.name, mode: "insensitive" },
          id: { not: id },
        },
        select: { id: true },
      });
      if (nameClash) {
        throw new AppError(
          409,
          "CONFLICT",
          "A brand with this name already exists"
        );
      }
    }

    const data: Prisma.BrandUpdateInput = {
      version: { increment: 1 },
    };

    if (fields.name !== undefined) data.name = fields.name;
    if (fields.slug !== undefined) data.slug = fields.slug;
    if (fields.description !== undefined) data.description = fields.description;
    if (fields.logoUrl !== undefined) data.logoUrl = fields.logoUrl;
    if (fields.status !== undefined) data.status = fields.status;

    const updated = await tx.brand.updateMany({
      where: { id, version },
      data,
    });

    if (updated.count === 0) {
      throw new AppError(
        409,
        "CONFLICT",
        "Record was modified by another request. Please reload and try again."
      );
    }

    // Bump updatedAt on linked products when brand name changes so sync picks them up
    if (fields.name !== undefined && fields.name !== existing.name) {
      await tx.product.updateMany({
        where: { brandId: id },
        data: { updatedAt: new Date() },
      });
    }

    const fresh = await tx.brand.findUniqueOrThrow({
      where: { id },
      include: {
        _count: {
          select: { products: { where: { status: "ACTIVE" } } },
        },
      },
    });

    return toAdminBrand(fresh);
  });
  await invalidateEntity("brands");
  await invalidateEntity("products");
  return result;
}

export async function bulkBrands(input: BulkActionInput): Promise<{ affected: number }> {
  const result = await db.$transaction(async (tx) => {
    if (input.action === "setStatus") {
      const res = await tx.brand.updateMany({
        where: { id: { in: input.ids } },
        data: { status: input.status, version: { increment: 1 } },
      });
      return { affected: res.count };
    }

    await tx.product.updateMany({
      where: { brandId: { in: input.ids } },
      data: { brandId: null, updatedAt: new Date() },
    });
    await tx.category.updateMany({
      where: { brandId: { in: input.ids } },
      data: { brandId: null, updatedAt: new Date() },
    });
    const res = await tx.brand.deleteMany({
      where: { id: { in: input.ids } },
    });
    return { affected: res.count };
  });
  await invalidateEntity("brands");
  await invalidateEntity("categories");
  await invalidateEntity("products");
  return result;
}

export async function getBrandChanges(
  cursorStr: string | undefined,
  limit: number
) {
  const safeCutoff = new Date(Date.now() - 2 * 60 * 1000);
  let cursor = null as ReturnType<typeof decodeCursor>;
  if (cursorStr) {
    cursor = decodeCursor(cursorStr);
    if (!cursor) {
      throw new AppError(400, "BAD_REQUEST", "Invalid cursor");
    }
  }

  const where: Prisma.BrandWhereInput = {
    updatedAt: { lt: safeCutoff },
    ...(cursor
      ? {
        OR: [
          { updatedAt: { gt: cursor.updatedAt } },
          { updatedAt: cursor.updatedAt, id: { gt: cursor.id } },
        ],
      }
      : {}),
  };

  const rows = await db.brand.findMany({
    where,
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    include: {
      _count: {
        select: { products: { where: { status: "ACTIVE" } } },
      },
    },
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = last
    ? encodeCursor(last.updatedAt, last.id)
    : (cursorStr ?? encodeCursor(new Date(0), ""));

  const data = pageRows.map((row) =>
    row.status === "ACTIVE"
      ? toPublicBrand(row)
      : {
        id: row.id,
        status: row.status,
        updatedAt: row.updatedAt.toISOString(),
      }
  );

  return { data, nextCursor, hasMore };
}
