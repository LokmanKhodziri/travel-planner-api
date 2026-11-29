export interface Pagination {
  page: number;
  limit: number;
  offset: number;
}

export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasMore: boolean;
}

export function toPagination(page: number, limit: number): Pagination {
  return { page, limit, offset: (page - 1) * limit };
}

export function paginate<T>(
  items: T[],
  total: number,
  { page, limit }: Pagination,
): Paginated<T> {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    items,
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages,
  };
}
