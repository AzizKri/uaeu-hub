export function parseId(id: string | undefined): number {
    if (!id) return -1;
    const parsed = Number(id);
    return Number.isNaN(parsed) ? -1 : parsed;
}
