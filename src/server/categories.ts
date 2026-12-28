import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import {
  buildPaginationMeta,
  decodeCursor,
  encodeCursor,
  parseSort,
  type PaginationMeta,
} from "@/lib/pagination";
import type { CategoryPatchInput } from "@/schemas/category";
import type { BulkActionInput } from "@/schemas/common";
import type { Prisma, Status } from "@/generated/prisma/client";
import { invalidateEntity, readCache, writeCache } from "@/lib/cache";

const CATEGORY_SORT_FIELDS = ["createdAt", "name", "sortOrder"] as const;

export interface PublicCategory {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  longDescription: string | null;
  icon: string | null;
  image: string | null;
  features: string[];
  clients: string[];
  fsc: string | null;
  manufacturer: string | null;
  brandSlug: string | null;
  industries: string[];
  partCount: number | null;
  productCount: number;
  sortOrder: number;
  status: Status;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCategory extends PublicCategory {
  brandId: string | null;
  version: number;
  extra: Record<string, unknown> | null;
}

type CategoryRow = {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  longDescription: string | null;
  icon: string | null;
  image: string | null;
  features: string[];
  clients: string[];
  fsc: string | null;
  brands: Array<{ brand: { id: string; name: string; slug: string; status: Status } }>;
  industries: Array<{ slug: string; status: Status }>;
  partCount: number | null;
  sortOrder: number;
  status: Status;
  version: number;
  extra: Prisma.JsonValue | null;
  createdAt: Date;
  updatedAt: Date;
  _count?: { products: number };
};

function toPublicCategory(row: CategoryRow): PublicCategory {
  const primaryBrand = row.brands?.[0]?.brand;
  const brandActive = primaryBrand && primaryBrand.status === "ACTIVE";
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    longDescription: row.longDescription,
    icon: row.icon,
    image: row.image,
    features: row.features,
    clients: row.clients,
    fsc: row.fsc,
    manufacturer: brandActive ? primaryBrand!.name : null,
    brandSlug: brandActive ? primaryBrand!.slug : null,
    industries: row.industries
      .filter((i) => i.status === "ACTIVE")
      .map((i) => i.slug),
    partCount: row.partCount,
    productCount: row._count?.products ?? 0,
    sortOrder: row.sortOrder,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAdminCategory(row: CategoryRow): AdminCategory {
  const primaryBrand = row.brands?.[0]?.brand;
  return {
    ...toPublicCategory(row),
    manufacturer: primaryBrand?.name ?? null,
    brandSlug: primaryBrand?.slug ?? null,
    brandId: primaryBrand?.id ?? null,
    industries: row.industries.map((i) => i.slug),
    version: row.version,
    extra:
      row.extra && typeof row.extra === "object" && !Array.isArray(row.extra)
        ? (row.extra as Record<string, unknown>)
        : null,
  };
}

const categoryInclude = {
  brands: { include: { brand: { select: { id: true, name: true, slug: true, status: true } } } },
  industries: { select: { slug: true, status: true } },
  _count: {
    select: {
      products: {
        where: { product: { status: "ACTIVE" as const } },
      },
    },
  },
} satisfies Prisma.CategoryInclude;

export interface ListCategoriesParams {
  page: number;
  limit: number;
  sort?: string;
  q?: string;
  status?: Status;
  industry?: string;
  fsc?: string;
  publicOnly?: boolean;
}

export async function listCategories(params: ListCategoriesParams): Promise<{
  data: AdminCategory[] | PublicCategory[];
  pagination: PaginationMeta;
}> {
  const sort = parseSort(params.sort, CATEGORY_SORT_FIELDS, "createdAt", "desc");
  if (!sort) {
    throw new AppError(400, "BAD_REQUEST", "Invalid sort parameter");
  }

  const where: Prisma.CategoryWhereInput = {};
  if (params.publicOnly) {
    where.status = "ACTIVE";
  } else if (params.status) {
    where.status = params.status;
  }

  if (params.fsc) where.fsc = params.fsc;
  if (params.industry) {
    where.industries = {
      some: { slug: params.industry.toLowerCase() },
    };
  }
  if (params.q && params.q.trim()) {
    where.name = { contains: params.q.trim(), mode: "insensitive" };
  }

  const orderBy: Prisma.CategoryOrderByWithRelationInput[] = [
    { [sort.field]: sort.direction },
    { id: sort.direction },
  ];

  const cacheScope = `list:${JSON.stringify(params)}`;
  if (params.publicOnly) {
    const cached = await readCache<{ data: PublicCategory[]; pagination: PaginationMeta }>("categories", cacheScope);
    if (cached) return cached;
  }

  const [total, rows] = await Promise.all([
    db.category.count({ where }),
    db.category.findMany({
      where,
      orderBy,
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      include: categoryInclude,
    }),
  ]);

  const result = {
    data: params.publicOnly
      ? rows.map(toPublicCategory)
      : rows.map(toAdminCategory),
    pagination: buildPaginationMeta(params.page, params.limit, total),
  };
  if (params.publicOnly) await writeCache("categories", cacheScope, result);
  return result;
}

export async function getCategoryAdmin(id: string): Promise<AdminCategory> {
  const row = await db.category.findUnique({
    where: { id },
    include: categoryInclude,
  });
  if (!row) {
    throw new AppError(404, "NOT_FOUND", "Category not found");
  }
  return toAdminCategory(row);
}

export async function getCategoryPublic(
  idOrSlug: string
): Promise<PublicCategory> {
  const scope = `public:${idOrSlug.toLowerCase()}`;
  const cached = await readCache<PublicCategory>("categories", scope);
  if (cached) return cached;

  const row = await db.category.findFirst({
    where: {
      status: "ACTIVE",
      OR: [{ id: idOrSlug }, { slug: idOrSlug.toLowerCase() }],
    },
    include: categoryInclude,
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Category not found");

  const result = toPublicCategory(row);
  await writeCache("categories", scope, result);
  return result;
}

export async function updateCategory(
  id: string,
  input: CategoryPatchInput
): Promise<AdminCategory> {
  const { version, industries, brandId, ...fields } = input;

  const result = await db.$transaction(async (tx) => {
    const existing = await tx.category.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Category not found");
    }

    if (existing.version !== version) {
      throw new AppError(
        409,
        "CONFLICT",
        "Record was modified by another request. Please reload and try again."
      );
    }

    if (fields.slug !== undefined && fields.slug !== existing.slug) {
      const clash = await tx.category.findUnique({
        where: { slug: fields.slug },
        select: { id: true },
      });
      if (clash && clash.id !== id) {
        throw new AppError(
          409,
          "CONFLICT",
          `A category with slug "${fields.slug}" already exists`
        );
      }
    }

    if (
      fields.name !== undefined &&
      fields.name.toLowerCase() !== existing.name.toLowerCase()
    ) {
      const nameClash = await tx.category.findFirst({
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
          `A category with name "${fields.name}" already exists`
        );
      }
    }

    let resolvedBrandId: string | null | undefined = undefined;
    if (brandId !== undefined) {
      if (brandId === null) {
        resolvedBrandId = null;
      } else {
        const brand = await tx.brand.findUnique({
          where: { id: brandId },
          select: { id: true },
        });
        if (!brand) {
          throw new AppError(400, "VALIDATION_ERROR", "Invalid brandId");
        }
        resolvedBrandId = brand.id;
      }
    }

    let industryIds: string[] | undefined = undefined;
    if (industries !== undefined) {
      const found = await tx.category.findMany({
        where: {
          OR: [
            { slug: { in: industries.map((s) => s.toLowerCase()) } },
            { id: { in: industries } },
          ],
        },
        select: { id: true, slug: true },
      });
      const missing = industries.filter(
        (ref) =>
          !found.some((f) => f.id === ref || f.slug === ref.toLowerCase())
      );
      if (missing.length > 0) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          `Unknown industry reference(s): ${missing.join(", ")}`
        );
      }
      industryIds = found.map((f) => f.id);
    }

    const updated = await tx.category.updateMany({
      where: { id, version },
      data: {
        version: { increment: 1 },
        ...(fields.name !== undefined ? { name: fields.name } : {}),
        ...(fields.slug !== undefined ? { slug: fields.slug } : {}),
        ...(fields.description !== undefined
          ? { description: fields.description }
          : {}),
        ...(fields.longDescription !== undefined
          ? { longDescription: fields.longDescription }
          : {}),
        ...(fields.icon !== undefined ? { icon: fields.icon } : {}),
        ...(fields.image !== undefined ? { image: fields.image } : {}),
        ...(fields.features !== undefined ? { features: fields.features } : {}),
        ...(fields.clients !== undefined ? { clients: fields.clients } : {}),
        ...(fields.fsc !== undefined ? { fsc: fields.fsc } : {}),
        ...(fields.partCount !== undefined
          ? { partCount: fields.partCount }
          : {}),
        ...(fields.sortOrder !== undefined
          ? { sortOrder: fields.sortOrder }
          : {}),
        ...(fields.status !== undefined ? { status: fields.status } : {}),
        ...(resolvedBrandId !== undefined ? {} : {}),
      },
    });

    if (updated.count === 0) {
      throw new AppError(
        409,
        "CONFLICT",
        "Record was modified by another request. Please reload and try again."
      );
    }

    if (industryIds !== undefined) {
      await tx.category.update({
        where: { id },
        data: {
          industries: {
            set: industryIds.map((indId) => ({ id: indId })),
          },
        },
      });
    }

    if (resolvedBrandId !== undefined) {
      await tx.brandCategory.deleteMany({ where: { categoryId: id } });
      if (resolvedBrandId) {
        await tx.brandCategory.create({ data: { brandId: resolvedBrandId, categoryId: id } });
      }
    }

    // Bump updatedAt on linked products if name or slug changed so sync picks them up
    const nameChanged =
      fields.name !== undefined && fields.name !== existing.name;
    const slugChanged =
      fields.slug !== undefined && fields.slug !== existing.slug;
    if (nameChanged || slugChanged) {
      await tx.product.updateMany({
        where: { categories: { some: { categoryId: id } } },
        data: { updatedAt: new Date() },
      });
    }

    const fresh = await tx.category.findUniqueOrThrow({
      where: { id },
      include: categoryInclude,
    });

    return toAdminCategory(fresh);
  });
  await invalidateEntity("categories");
  await invalidateEntity("products");
  return result;
}

export async function bulkCategories(
  input: BulkActionInput
): Promise<{ affected: number }> {
  const result = await db.$transaction(async (tx) => {
    if (input.action === "setStatus") {
      const res = await tx.category.updateMany({
        where: { id: { in: input.ids } },
        data: { status: input.status, version: { increment: 1 } },
      });
      return { affected: res.count };
    }

    // Bump linked products before deleting the categories so sync picks up
    // the removed category links (ProductCategory rows cascade on delete).
    await tx.product.updateMany({
      where: { categories: { some: { categoryId: { in: input.ids } } } },
      data: { updatedAt: new Date() },
    });
    const res = await tx.category.deleteMany({
      where: { id: { in: input.ids } },
    });
    return { affected: res.count };
  });
  await invalidateEntity("categories");
  await invalidateEntity("products");
  return result;
}

export async function getCategoryChanges(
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

  const where: Prisma.CategoryWhereInput = {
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

  const rows = await db.category.findMany({
    where,
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    include: categoryInclude,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = last
    ? encodeCursor(last.updatedAt, last.id)
    : (cursorStr ?? encodeCursor(new Date(0), ""));

  const data = pageRows.map((row) =>
    row.status === "ACTIVE"
      ? toPublicCategory(row)
      : {
        id: row.id,
        status: row.status,
        updatedAt: row.updatedAt.toISOString(),
      }
  );

  return { data, nextCursor, hasMore };
}
