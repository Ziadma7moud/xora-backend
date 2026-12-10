// `page` and `limit` of the list endpoints. The contract validator has already checked them.
export function paging({ page = 1, limit = 20 }) {
  return { page: Number(page), limit: Number(limit), skip: (Number(page) - 1) * Number(limit) };
}
