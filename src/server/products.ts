import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import {
  buildPaginationMeta,
  decodeCursor,
  encodeCursor,
  parseSort,
  type PaginationMeta,
} from "@/lib/pagination";
import {
  computeProductDerived,
  type ProductPatchInput,
} from "@/schemas/product";
import type { BulkActionInput } from "@/schemas/common";
import { Prisma, type Status } from "@/generated/prisma/client";
import { invalidateEntity, readCache, writeCache } from "@/lib/cache";

const PRODUCT_SORT_FIELDS = ["createdAt", "shortDescription"] as const;

export interface PublicProductCategory {
  id: string;
  name: string;
  slug: string;
}

export interface AdminProductCategory extends PublicProductCategory {
  status: Status;
  isPrimary: boolean;
  sortOrder: number;
}

export interface PublicProduct {
  id: string;
  partNumber: string;
  slug: string;
  shortDescription: string;
  displayTitle: string;
  description: string | null;
  recordDescription: string | null;
  nsn: string | null;
  cage: string | null;
  fsg: string | null;
  fsc: string | null;
  type: string | null;
  typeSlug: string | null;
  condition: string | null;
  stockStatus: string | null;
  manufacturer: string | null;
  /** Primary category slug, kept for backward compatibility. */
  category: string | null;
  categorySlug: string | null;
  categories: PublicProductCategory[];
  quantityAvailable: number | null;
  imageUrl: string | null;
  crossReferences: string[];
  tags: string[];
  keywords: string;
  aliases: string[];
  specifications: Record<string, string | string[]> | null;
  status: Status;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProduct extends Omit<PublicProduct, "categories"> {
  categories: AdminProductCategory[];
  brandId: string | null;
  /** Primary category ID, kept for backward compatibility. */
  categoryId: string | null;
  version: number;
  extra: Record<string, unknown> | null;
}

type ProductCategoryRow = {
  categoryId: string;
  isPrimary: boolean;
  sortOrder: number;
  category: { id: string; name: string; slug: string; status: Status };
};

type ProductRow = {
  id: string;
  partNumber: string;
  slug: string;
  shortDescription: string;
  displayTitle: string | null;
  description: string | null;
  nsn: string | null;
  cage: string | null;
  fsg: string | null;
  fsc: string | null;
  type: string | null;
  typeSlug: string | null;
  condition: string | null;
  stockStatus: string | null;
  quantityAvailable: number | null;
  imageUrl: string | null;
  crossReferences: string[];
  tags: string[];
  specifications: Prisma.JsonValue | null;
  extra: Prisma.JsonValue | null;
  brandId: string | null;
  brand: { name: string; slug: string; status: Status } | null;
  categories: ProductCategoryRow[];
  status: Status;
  version: number;
  createdAt: Date;
  updatedAt: Date;
};

const productInclude = {
  brand: { select: { name: true, slug: true, status: true } },
  categories: {
    select: {
      categoryId: true,
      isPrimary: true,
      sortOrder: true,
      category: { select: { id: true, name: true, slug: true, status: true } },
    },
    orderBy: [{ isPrimary: "desc" }, { sortOrder: "asc" }],
  },
} satisfies Prisma.ProductInclude;

function sortCategoryRows(rows: ProductCategoryRow[]): ProductCategoryRow[] {
  return [...rows].sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
    const byName = a.category.name.localeCompare(b.category.name);
    if (byName !== 0) return byName;
    return a.category.id.localeCompare(b.category.id);
  });
}

function toPublicProduct(row: ProductRow): PublicProduct {
  const brandActive = row.brand && row.brand.status === "ACTIVE";
  const sortedCategories = sortCategoryRows(row.categories);
  const primaryCategory =
    sortedCategories.find((c) => c.isPrimary)?.category ?? null;
  const categoryActive =
    primaryCategory && primaryCategory.status === "ACTIVE";
  const derived = computeProductDerived(row);

  return {
    id: row.id,
    partNumber: row.partNumber,
    slug: row.slug,
    shortDescription: row.shortDescription,
    displayTitle: row.displayTitle ?? row.shortDescription,
    description: row.description,
    recordDescription: derived.recordDescription,
    nsn: row.nsn,
    cage: row.cage,
    fsg: row.fsg,
    fsc: row.fsc,
    type: row.type,
    typeSlug: row.typeSlug,
    condition: row.condition,
    stockStatus: row.stockStatus,
    manufacturer: brandActive ? row.brand!.name : null,
    category: categoryActive ? primaryCategory!.slug : null,
    categorySlug: categoryActive ? primaryCategory!.slug : null,
    categories: sortedCategories
      .filter((c) => c.category.status === "ACTIVE")
      .map((c) => ({
        id: c.category.id,
        name: c.category.name,
        slug: c.category.slug,
      })),
    quantityAvailable: row.quantityAvailable,
    imageUrl: row.imageUrl,
    crossReferences: row.crossReferences,
    tags: row.tags,
    keywords: derived.keywords,
    aliases: derived.aliases,
    specifications:
      row.specifications && typeof row.specifications === "object"
        ? (row.specifications as Record<string, string | string[]>)
        : null,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function toAdminProduct(row: ProductRow): AdminProduct {
  const sortedCategories = sortCategoryRows(row.categories);
  const primaryRow = sortedCategories.find((c) => c.isPrimary) ?? null;
  const publicProduct = toPublicProduct(row);

  return {
    ...publicProduct,
    categories: sortedCategories.map((c) => ({
      id: c.category.id,
      name: c.category.name,
      slug: c.category.slug,
      status: c.category.status,
      isPrimary: c.isPrimary,
      sortOrder: c.sortOrder,
    })),
    manufacturer: row.brand?.name ?? null,
    category: primaryRow?.category.slug ?? null,
    categorySlug: primaryRow?.category.slug ?? null,
    brandId: row.brandId,
    categoryId: primaryRow?.categoryId ?? null,
    version: row.version,
    extra:
      row.extra && typeof row.extra === "object" && !Array.isArray(row.extra)
        ? (row.extra as Record<string, unknown>)
        : null,
  };
}

export interface ListProductsParams {
  page: number;
  limit: number;
  sort?: string;
  q?: string;
  status?: Status;
  category?: string;
  brand?: string;
  partNumber?: string;
  nsn?: string;
  cage?: string;
  fsg?: string;
  fsc?: string;
  typeSlug?: string;
  condition?: string;
  stockStatus?: string;
  crossReference?: string;
  publicOnly?: boolean;
}

export async function listProducts(params: ListProductsParams): Promise<{
  data: AdminProduct[] | PublicProduct[];
  pagination: PaginationMeta;
}> {
  const sort = parseSort(params.sort, PRODUCT_SORT_FIELDS, "createdAt", "desc");
  if (!sort) {
    throw new AppError(400, "BAD_REQUEST", "Invalid sort parameter");
  }

  const where: Prisma.ProductWhereInput = {};
  if (params.publicOnly) {
    where.status = "ACTIVE";
  } else if (params.status) {
    where.status = params.status;
  }

  if (params.q && params.q.trim()) {
    const q = params.q.trim();
    where.OR = [
      { partNumber: { contains: q, mode: "insensitive" } },
      { nsn: { contains: q, mode: "insensitive" } },
      { shortDescription: { contains: q, mode: "insensitive" } },
    ];
  }

  if (params.category) {
    where.categories = {
      some: {
        category: {
          slug: params.category.toLowerCase(),
          ...(params.publicOnly ? { status: "ACTIVE" } : {}),
        },
      },
    };
  }
  if (params.brand) {
    where.brand = {
      slug: params.brand.toLowerCase(),
      ...(params.publicOnly ? { status: "ACTIVE" } : {}),
    };
  }
  if (params.partNumber) {
    where.partNumber = { equals: params.partNumber.trim().toUpperCase() };
  }
  if (params.nsn) where.nsn = params.nsn.trim();
  if (params.cage) where.cage = params.cage.trim();
  if (params.fsg) where.fsg = params.fsg.trim();
  if (params.fsc) where.fsc = params.fsc.trim();
  if (params.typeSlug) where.typeSlug = params.typeSlug.trim().toLowerCase();
  if (params.condition) where.condition = params.condition.trim();
  if (params.stockStatus) where.stockStatus = params.stockStatus.trim();
  if (params.crossReference) {
    where.crossReferences = { has: params.crossReference.trim() };
  }

  const orderBy: Prisma.ProductOrderByWithRelationInput[] = [
    { [sort.field]: sort.direction },
    { id: sort.direction },
  ];

  const cacheScope = `list:${JSON.stringify(params)}`;
  if (params.publicOnly) {
    const cached = await readCache<{ data: PublicProduct[]; pagination: PaginationMeta }>("products", cacheScope);
    if (cached) return cached;
  }

  const [total, rows] = await Promise.all([
    db.product.count({ where }),
    db.product.findMany({
      where,
      orderBy,
      skip: (params.page - 1) * params.limit,
      take: params.limit,
      include: productInclude,
    }),
  ]);

  const result = {
    data: params.publicOnly
      ? rows.map(toPublicProduct)
      : rows.map(toAdminProduct),
    pagination: buildPaginationMeta(params.page, params.limit, total),
  };
  if (params.publicOnly) {
    await writeCache("products", cacheScope, result);
  }
  return result;
}

export async function getProductAdmin(id: string): Promise<AdminProduct> {
  const cached = await readCache<AdminProduct>("products", `admin:${id}`);
  if (cached) return cached;

  const row = await db.product.findUnique({
    where: { id },
    include: productInclude,
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Product not found");

  const result = toAdminProduct(row);
  await writeCache("products", `admin:${id}`, result);
  return result;
}

export async function getProductPublic(idOrSlug: string): Promise<PublicProduct> {
  const scope = `public:${idOrSlug.toLowerCase()}`;
  const cached = await readCache<PublicProduct>("products", scope);
  if (cached) return cached;

  const row = await db.product.findFirst({
    where: {
      status: "ACTIVE",
      OR: [{ id: idOrSlug }, { slug: idOrSlug.toLowerCase() }],
    },
    include: productInclude,
  });
  if (!row) throw new AppError(404, "NOT_FOUND", "Product not found");

  const result = toPublicProduct(row);
  await writeCache("products", scope, result);
  return result;
}

export async function updateProduct(
  id: string,
  input: ProductPatchInput
): Promise<AdminProduct> {
  const { version, specifications, brandId, categoryId, categoryIds, ...fields } =
    input;

  const result = await db.$transaction(async (tx) => {
    const existing = await tx.product.findUnique({ where: { id } });
    if (!existing) {
      throw new AppError(404, "NOT_FOUND", "Product not found");
    }

    if (existing.version !== version) {
      throw new AppError(
        409,
        "CONFLICT",
        "Record was modified by another request. Please reload and try again."
      );
    }

    if (fields.slug !== undefined && fields.slug !== existing.slug) {
      const clash = await tx.product.findUnique({
        where: { slug: fields.slug },
        select: { id: true },
      });
      if (clash) {
        throw new AppError(
          409,
          "CONFLICT",
          "A product with this slug already exists"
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

    const nextPartNumber = fields.partNumber ?? existing.partNumber;
    const nextBrandId =
      resolvedBrandId !== undefined ? resolvedBrandId : existing.brandId;

    if (
      nextPartNumber !== existing.partNumber ||
      nextBrandId !== existing.brandId
    ) {
      const pnClash = await tx.product.findFirst({
        where: {
          partNumber: nextPartNumber,
          brandId: nextBrandId,
          id: { not: id },
        },
        select: { id: true },
      });
      if (pnClash) {
        throw new AppError(
          409,
          "CONFLICT",
          nextBrandId === null
            ? `A product with part number "${nextPartNumber}" and no manufacturer already exists`
            : `A product with part number "${nextPartNumber}" already exists for this manufacturer`
        );
      }
    }

    if (categoryId !== undefined && categoryIds !== undefined) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Provide either categoryId or categoryIds, not both"
      );
    }

    let categoryList: string[] | undefined = undefined;
    if (categoryIds !== undefined) {
      categoryList = categoryIds;
    } else if (categoryId !== undefined) {
      categoryList = categoryId === null ? [] : [categoryId];
    }

    if (categoryList !== undefined && categoryList.length > 0) {
      if (new Set(categoryList).size !== categoryList.length) {
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          "Duplicate category IDs are not allowed"
        );
      }
      const found = await tx.category.findMany({
        where: { id: { in: categoryList } },
        select: { id: true },
      });
      if (found.length !== categoryList.length) {
        const foundIds = new Set(found.map((c) => c.id));
        const missing = categoryList.filter((id) => !foundIds.has(id));
        throw new AppError(
          400,
          "VALIDATION_ERROR",
          `Unknown category ID(s): ${missing.join(", ")}`
        );
      }
    }

    const data: Prisma.ProductUncheckedUpdateManyInput = {
      version: { increment: 1 },
      ...fields,
      ...(specifications !== undefined
        ? {
          specifications:
            specifications === null
              ? Prisma.DbNull
              : (specifications as Prisma.InputJsonValue),
        }
        : {}),
      ...(resolvedBrandId !== undefined ? { brandId: resolvedBrandId } : {}),
    };

    const updated = await tx.product.updateMany({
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

    if (categoryList !== undefined) {
      await tx.productCategory.deleteMany({ where: { productId: id } });
      if (categoryList.length > 0) {
        await tx.productCategory.createMany({
          data: categoryList.map((categoryIdValue, index) => ({
            productId: id,
            categoryId: categoryIdValue,
            isPrimary: index === 0,
            sortOrder: index,
          })),
        });
      }
    }

    const fresh = await tx.product.findUniqueOrThrow({
      where: { id },
      include: productInclude,
    });

    return toAdminProduct(fresh);
  });
  await invalidateEntity("products");
  return result;
}

export async function bulkProducts(
  input: BulkActionInput
): Promise<{ affected: number }> {
  if (input.action === "setStatus") {
    const res = await db.product.updateMany({
      where: { id: { in: input.ids } },
      data: { status: input.status, version: { increment: 1 } },
    });
    await invalidateEntity("products");
    return { affected: res.count };
  }

  const res = await db.product.deleteMany({
    where: { id: { in: input.ids } },
  });
  await invalidateEntity("products");
  return { affected: res.count };
}

export async function getProductChanges(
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

  const where: Prisma.ProductWhereInput = {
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

  const rows = await db.product.findMany({
    where,
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit + 1,
    include: productInclude,
  });

  const hasMore = rows.length > limit;
  const pageRows = hasMore ? rows.slice(0, limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor = last
    ? encodeCursor(last.updatedAt, last.id)
    : (cursorStr ?? encodeCursor(new Date(0), ""));

  const data = pageRows.map((row) =>
    row.status === "ACTIVE"
      ? toPublicProduct(row)
      : {
        id: row.id,
        status: row.status,
        updatedAt: row.updatedAt.toISOString(),
      }
  );

  return { data, nextCursor, hasMore };
}
