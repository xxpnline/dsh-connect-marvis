//#region src/util.ts
/**
* P2 code-quality clean-up: one isRecord for the whole bundle.
*
* The same three-line guard had been copy-pasted into ten runtime modules and four client
* modules; the copies had already drifted (`cloud-accounts.ts` also rejects arrays, the rest
* do not). A single definition cannot drift, and it gives one place to document the contract.
*/
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
//#endregion
export { isRecord };
