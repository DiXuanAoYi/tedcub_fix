export interface AccountProfileHealthInput {
  id: string;
  label: string;
  proxyServer?: string;
  exitIp?: string;
  latencyMs?: number | null;
  timezone?: string;
  language?: string;
  expectedTimezone?: string;
  riskAlerts24h?: number;
}

export interface AccountHealthCheckResult {
  id: string;
  label: string;
  status: "healthy" | "warning" | "critical";
  score: number; // 0-100
  issues: string[];
}

export function evaluateAccountProfilesHealth(
  profiles: AccountProfileHealthInput[],
  isEn = false,
): AccountHealthCheckResult[] {
  const ipCounts = new Map<string, number>();
  for (const p of profiles) {
    const ip = (p.exitIp || "").trim();
    if (ip) ipCounts.set(ip, (ipCounts.get(ip) || 0) + 1);
  }

  return profiles.map((p) => {
    const issues: string[] = [];
    let score = 100;

    const ip = (p.exitIp || "").trim();
    if (!p.proxyServer?.trim()) {
      issues.push(
        isEn
          ? "No dedicated proxy configured (using host direct IP)"
          : "未配置独立出口代理（正在复用本机直连 IP）",
      );
      score -= 25;
    }
    if (ip && (ipCounts.get(ip) || 0) > 1) {
      issues.push(
        isEn
          ? `Shared exit IP collision detected (${ip} used by ${ipCounts.get(ip)} accounts)`
          : `检测到出口 IP 撞车（${ip} 被 ${ipCounts.get(ip)} 个账号共用）`,
      );
      score -= 50;
    }
    if (typeof p.latencyMs === "number" && p.latencyMs > 1200) {
      issues.push(
        isEn
          ? `High proxy latency (${p.latencyMs}ms)`
          : `代理延迟过高（${p.latencyMs}ms）`,
      );
      score -= 15;
    }
    if (p.timezone && p.expectedTimezone && p.timezone !== p.expectedTimezone) {
      issues.push(
        isEn
          ? `Timezone mismatch (${p.timezone} vs ${p.expectedTimezone})`
          : `时区与代理归属地不一致（${p.timezone} ≠ ${p.expectedTimezone}）`,
      );
      score -= 20;
    }
    if ((p.riskAlerts24h || 0) > 0) {
      issues.push(
        isEn
          ? `${p.riskAlerts24h} risk alert(s) in the last 24h`
          : `近 24 小时触发 ${p.riskAlerts24h} 次风控告警`,
      );
      score -= Math.min(35, (p.riskAlerts24h || 0) * 15);
    }

    const clamped = Math.max(0, score);
    const status: AccountHealthCheckResult["status"] =
      clamped < 55 ? "critical" : clamped < 85 ? "warning" : "healthy";

    return {
      id: p.id,
      label: p.label,
      status,
      score: clamped,
      issues,
    };
  });
}
