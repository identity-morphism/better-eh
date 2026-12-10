/**
 * Reading position, now one face of the library store.
 *
 * The per-gallery record used to live here alone (`eh:resume:v1`); it is the library's `lastPage`
 * now, migrated on first read. This module stays as the compatibility seam for the resume callers
 * (viewer, gallery header) and their tests.
 */

export * from "./library";
