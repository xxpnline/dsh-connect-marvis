//#region src/rescue-check.ts
/**
* Build the auto-fold verdict.
*
* @param source - resolves the three services, or undefined when the plugin cannot probe.
* @returns the verdict, always non-empty and safe to render.
*/
function rescueServicesVerdict(source) {
	const base = {
		id: "rescue.services",
		label: "自动折叠",
		labelEn: "Auto-fold"
	};
	if (source === void 0) return {
		...base,
		level: "ok",
		detail: "未接入宿主服务探测；超窗时折叠会自行降级，不影响使用"
	};
	let services;
	try {
		services = source();
	} catch {
		services = null;
	}
	if (services === null) return {
		...base,
		level: "warn",
		detail: "无法读取宿主服务状态；折叠会在需要时自行降级"
	};
	const available = [
		services.meter,
		services.compaction,
		services.agents
	].filter(Boolean).length;
	if (services.compaction && services.meter && services.agents) return {
		...base,
		level: "ok",
		detail: "宿主压缩服务可用：超窗时优先用宿主的 compaction 事务折叠历史"
	};
	return {
		...base,
		level: "ok",
		detail: `宿主压缩服务 ${available}/3 可用（compaction 在 preset 隔离域内，宿主平面读不到）；超窗时改用插件自带的本地折叠：自己生成摘要并重发，不影响使用`
	};
}
//#endregion
export { rescueServicesVerdict };
