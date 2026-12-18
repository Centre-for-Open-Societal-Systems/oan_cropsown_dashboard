"use client"

// The Crop Sown Registry dashboard: KPIs, area sown by region (map with
// drill-down), area by crop, land tenure, registrations over time, planned vs
// actual crop area, productivity and production forecast. Laid out as a grid
// of band panels.

import { useMemo } from "react"
import { MapPinned, Ruler, Sprout, Users, Wheat } from "lucide-react"
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"

import { useChartGroupData, type ChartRow } from "@/hooks/use-chart-group"
import { MapWhenVisible } from "@/components/lazy/map-when-visible"
import {
  BarList,
  BRIGHT,
  BRIGHT_SOFT,
  DeltaChip,
  EmptyPanel,
  RankList,
  REGISTRY_COLORS,
  RegistryCard,
  RegistryDonut,
  RegistryStat,
  formatCompact,
  formatFull,
} from "@/components/registry/registry-ui"
import {
  RegistryFilters,
  buildTrend,
  monthLabel,
  ownershipKind,
  toNumber,
  useRegistryTrend,
} from "@/components/registry/registry-data"
import { ExportDataButton } from "@/components/registry/export-button"

const CHART_NAMES = [
  "cropKpis",
  "cropAreaByCrop",
  "cropAreaByRegion",
  "cropTopWoredas",
  "cropLandTenureSplit",
  "cropTrendByMonth",
  "cropPlannedVsActual",
  "cropProductivity",
  "cropForecast",
]

// Module scope keeps the reference stable so the map's drill-down effect doesn't loop.
const CROP_CHILD_CHARTS = {
  zones: "cropAreaByZone",
  woredas: "cropAreaByWoreda",
  kebeles: "cropAreaByKebele",
}

const TENURE_COLORS: Record<string, string> = {
  Owner: BRIGHT.green,
  Tenant: BRIGHT.amber,
  "Crop share": BRIGHT.tealSoft,
  Unknown: "#9CA3AF",
}

// Contract titles, labels and empty states for planned vs actual, productivity
// and forecast panels (the dashboard has no translation mechanism).
const CHART_EMPTY_TEXT = {
  plannedVsActual: "No planning, sowing, cultivation or harvest records yet.",
  productivity: "No harvest records yet.",
  forecast: "No planning records yet.",
} as const
const CHART_LOADING_TEXT = "Loading…"
const CHART_ERROR_TEXT = "Could not load this chart."

const CHART_TICK = { fontSize: 9.5, fill: REGISTRY_COLORS.muted }
const CHART_LEGEND_PROPS = {
  align: "right" as const,
  verticalAlign: "top" as const,
  height: 18,
  iconType: "circle" as const,
  iconSize: 7,
  wrapperStyle: { fontSize: 10, color: REGISTRY_COLORS.ink2 },
}

const CROP_X_AXIS_PROPS = {
  dataKey: "crop",
  tickLine: false,
  axisLine: false,
  interval: 0,
  angle: -25,
  textAnchor: "end" as const,
  height: 38,
  tick: CHART_TICK,
  tickFormatter: truncateCropTick,
}

function yAxisProps(label: string) {
  return {
    tickLine: false,
    axisLine: false,
    width: 48,
    tick: CHART_TICK,
    tickFormatter: (value: number) => formatCompact(value),
    label: {
      value: label,
      angle: -90,
      position: "insideLeft" as const,
      offset: 6,
      style: { textAnchor: "middle" as const, fontSize: 9.5, fill: REGISTRY_COLORS.muted },
    },
  }
}

interface PlannedVsActualDatum {
  crop: string
  planned: number
  sown: number
  cultivated: number
  harvested: number
}

interface ProductivityDatum {
  crop: string
  yield: number
  qty: number
  area: number
}

interface ForecastDatum {
  crop: string
  forecast: number
  harvested: number
  planned: number
}

interface TooltipRow {
  label: string
  value: string
  color?: string
}

function formatMeasure(value: number, maxDigits = 2): string {
  if (!Number.isFinite(value)) return "0"
  return value.toLocaleString("en-US", { maximumFractionDigits: maxDigits })
}

function truncateCropTick(value: unknown): string {
  const text = String(value ?? "")
  return text.length > 12 ? `${text.slice(0, 11)}…` : text
}

/** Shared frame for Band 4 bar charts, keeping loading, error and empty states consistent. */
function CropChartCard({
  title,
  subtitle,
  empty,
  emptyMessage,
  minChartHeight = 180,
  header,
  children,
}: {
  title: string
  subtitle: string
  empty: boolean
  emptyMessage: string
  minChartHeight?: number
  header?: React.ReactNode
  children: React.ReactElement
}) {
  return (
    <RegistryCard
      dense
      title={title}
      subtitle={subtitle}
      className="flex min-h-[260px] flex-col overflow-hidden @[860px]:min-h-0"
      bodyClassName="flex min-h-0 flex-1 flex-col"
    >
      {header}
      <div className="min-h-0 flex-1 px-1 pb-1 pt-1">
        {empty ? (
          <EmptyPanel message={emptyMessage} className="px-3 pb-3 text-center" />
        ) : (
          <ResponsiveContainer width="100%" height="100%" minHeight={minChartHeight}>
            {children}
          </ResponsiveContainer>
        )}
      </div>
    </RegistryCard>
  )
}

function ChartTooltip({
  active,
  label,
  rows,
}: {
  active?: boolean
  label?: string | number
  rows: TooltipRow[]
}) {
  if (!active || rows.length === 0) return null
  return (
    <div
      className="rounded-[10px] border bg-white px-2.5 py-2 text-[11px] shadow-sm"
      style={{ borderColor: REGISTRY_COLORS.line, color: REGISTRY_COLORS.ink }}
    >
      {label !== undefined && label !== "" && (
        <div className="mb-1 font-semibold" style={{ color: REGISTRY_COLORS.ink }}>
          {String(label)}
        </div>
      )}
      <div className="grid gap-0.5">
        {rows.map((entry) => (
          <div key={entry.label} className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5" style={{ color: REGISTRY_COLORS.ink2 }}>
              {entry.color && <span className="h-2 w-2 flex-none rounded-full" style={{ background: entry.color }} />}
              {entry.label}
            </span>
            <strong className="font-semibold">{entry.value}</strong>
          </div>
        ))}
      </div>
    </div>
  )
}

/** Overall productivity in quintals per hectare: sum(qty_harvested) / sum(area_harvested), guarded against zero area. */
export function overallProductivity(rows: Array<{ qty_harvested?: unknown; area_harvested?: unknown }>): number {
  let qty = 0
  let area = 0
  for (const row of rows) {
    qty += toNumber(row.qty_harvested)
    area += toNumber(row.area_harvested)
  }
  return area > 0 ? qty / area : 0
}

export function CropSownDashboard({
  filters,
  geoJsonData,
  onMapFilterChange,
}: {
  filters: RegistryFilters
  geoJsonData?: any
  onMapFilterChange?: (filters: Record<string, string>) => void
}) {
  const { data, loading, error } = useChartGroupData(CHART_NAMES, { ...filters })
  const charts = data?.data || {}

  const kpis = charts.cropKpis?.[0] || null
  const totalArea = toNumber(kpis?.total_area)
  const ownedArea = toNumber(kpis?.owned_area)
  const farmers = toNumber(kpis?.farmers)
  const cropTypes = toNumber(kpis?.crop_types)
  const avgPlotSize = toNumber(kpis?.avg_plot_size)
  const woredasReporting = toNumber(kpis?.woredas_reporting)
  const ownedShare = totalArea > 0 ? (ownedArea / totalArea) * 100 : 0

  const failedCharts = useMemo(
    () => new Set((data?.errors || []).map((entry) => entry.chart)),
    [data?.errors]
  )
  const panelFallback = (chart: string, emptyMessage: string) =>
    loading ? CHART_LOADING_TEXT : failedCharts.has(chart) ? CHART_ERROR_TEXT : emptyMessage

  const plannedVsActual = useMemo<PlannedVsActualDatum[]>(
    () =>
      (charts.cropPlannedVsActual || []).slice(0, 10).map((row: ChartRow) => ({
        crop: String(row.crop || row.crop_code || "Unknown"),
        planned: toNumber(row.planned_area),
        sown: toNumber(row.sown_area),
        cultivated: toNumber(row.cultivated_area),
        harvested: toNumber(row.harvested_area),
      })),
    [charts.cropPlannedVsActual]
  )

  const productivityRows = useMemo(() => charts.cropProductivity || [], [charts.cropProductivity])
  const totalHarvestArea = useMemo(
    () => productivityRows.reduce((sum: number, row: ChartRow) => sum + toNumber(row.area_harvested), 0),
    [productivityRows]
  )
  const avgProductivity = useMemo(() => overallProductivity(productivityRows), [productivityRows])
  const avgProductivityDisplay =
    !loading && !failedCharts.has("cropProductivity") && totalHarvestArea > 0 ? formatFull(avgProductivity, 2) : "—"

  const productivityByCrop = useMemo<ProductivityDatum[]>(
    () =>
      productivityRows.slice(0, 10).map((row: ChartRow) => ({
        crop: String(row.crop || row.crop_code || "Unknown"),
        yield: toNumber(row.yield_per_ha),
        qty: toNumber(row.qty_harvested),
        area: toNumber(row.area_harvested),
      })),
    [productivityRows]
  )

  const forecastByCrop = useMemo<ForecastDatum[]>(
    () =>
      (charts.cropForecast || []).slice(0, 10).map((row: ChartRow) => ({
        crop: String(row.crop || row.crop_code || "Unknown"),
        forecast: toNumber(row.forecast_production),
        harvested: toNumber(row.harvested_quantity),
        planned: toNumber(row.planned_area),
      })),
    [charts.cropForecast]
  )

  const trend = useRegistryTrend(charts.cropTrendByMonth)

  // Panels are height-capped in the band grid, so the longest tails are trimmed
  // rather than allowed to overflow their card.
  const areaByCrop = useMemo(
    () =>
      (charts.cropAreaByCrop || []).slice(0, 10).map((row: any) => ({
        name: row.crop,
        value: toNumber(row.area),
      })),
    [charts.cropAreaByCrop]
  )

  const areaByRegion = useMemo(
    () =>
      (charts.cropAreaByRegion || []).map((row: any) => ({
        region: row.region,
        region_code: row.region_code,
        farmers: toNumber(row.farmers),
      })),
    [charts.cropAreaByRegion]
  )

  const topWoredas = useMemo(
    () =>
      (charts.cropTopWoredas || []).slice(0, 8).map((row: any) => ({
        name: row.woreda,
        value: toNumber(row.area),
      })),
    [charts.cropTopWoredas]
  )

  const tenureSegments = useMemo(
    () =>
      (charts.cropLandTenureSplit || [])
        .map((row: any) => {
          const kind = ownershipKind(row.ownership_type_code)
          return {
            name: String(row.ownership_type || kind || "Unknown"),
            value: toNumber(row.parcels),
            color: (kind && TENURE_COLORS[kind]) || BRIGHT.violet,
            sub: `${formatCompact(toNumber(row.area))} ha`,
          }
        })
        .filter((segment: { value: number }) => segment.value > 0),
    [charts.cropLandTenureSplit]
  )

  const tenureParcels = tenureSegments.reduce((acc: number, segment: { value: number }) => acc + segment.value, 0)

  // The seeded registry runs to the end of 2025, so anchor on the newest month
  // that actually has rows rather than on today's date.
  const recentMonths = useMemo(() => trend.series.slice(-12), [trend.series])

  const timeChartData = useMemo(
    () =>
      recentMonths.map((point) => ({
        period: monthLabel(point.period),
        registered: Math.round(point.totalArea),
        owned: Math.round(point.ownedArea),
      })),
    [recentMonths]
  )

  const areaTrend = buildTrend(trend.series, "totalArea", { cumulative: true })
  const farmerTrend = buildTrend(trend.series, "farmers", { cumulative: true })
  const plotTrend = buildTrend(trend.series, "avgArea")

  if (error) {
    return (
      <RegistryCard title="Crop Sown Registry">
        <div className="px-4 pb-5 pt-3 text-[12px]" style={{ color: REGISTRY_COLORS.red }}>
          Failed to load registry data: {error}
        </div>
      </RegistryCard>
    )
  }

  return (
    <div className="flex flex-[1_0_auto] flex-col gap-3 @[860px]:grid @[860px]:grid-rows-[auto_auto_minmax(280px,1.32fr)_minmax(215px,1fr)_minmax(240px,1fr)_auto]">
      {/* Title line */}
      <header className="flex flex-none flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h2 className="text-[16px] font-bold leading-tight tracking-[-0.3px]" style={{ color: REGISTRY_COLORS.ink }}>
          Crop Sown Registry
        </h2>
        <p className="text-[11px]" style={{ color: REGISTRY_COLORS.muted }}>
          National Crop Sown Registry Module
        </p>
      </header>

      {/* Band 1 — KPI ribbon */}
      <section className="grid flex-none grid-cols-2 gap-3 @[640px]:grid-cols-3 @[860px]:grid-cols-[1.07fr_1.08fr_0.82fr_1.04fr_0.94fr_1.05fr]">
        <RegistryStat
          icon={<Sprout className="h-7 w-7" strokeWidth={2.5} />}
          iconBg={BRIGHT_SOFT.green}
          iconColor={BRIGHT.green}
          tint="green"
          value={formatCompact(totalArea)}
          unit="ha"
          label="Hectares Sown"
          delta={areaTrend.delta}
          loading={loading}
        />
        <RegistryStat
          icon={<Users className="h-7 w-7" strokeWidth={2.5} />}
          iconBg={BRIGHT_SOFT.blue}
          iconColor={BRIGHT.blue}
          tint="blue"
          value={formatFull(farmers)}
          label="Farmers Reporting"
          delta={farmerTrend.delta}
          loading={loading}
        />
        <RegistryStat
          icon={<Wheat className="h-7 w-7" strokeWidth={2.5} />}
          iconBg={BRIGHT_SOFT.orange}
          iconColor={BRIGHT.orange}
          tint="peach"
          value={formatFull(cropTypes)}
          label="Crop Types"
          note="commodities"
          loading={loading}
        />
        <RegistryStat
          icon={<Ruler className="h-7 w-7" strokeWidth={2.5} />}
          iconBg={BRIGHT_SOFT.violet}
          iconColor={BRIGHT.violet}
          tint="violet"
          value={avgPlotSize.toFixed(2)}
          unit="ha"
          label="Avg. Plot Size"
          delta={plotTrend.delta}
          loading={loading}
        />
        <RegistryStat
          icon={<Sprout className="h-7 w-7" strokeWidth={2.5} />}
          iconBg={BRIGHT_SOFT.teal}
          iconColor={BRIGHT.teal}
          tint="teal"
          value={`${ownedShare.toFixed(1)}%`}
          label="Land Owned"
          note={`${formatCompact(ownedArea)} ha`}
          loading={loading}
        />
        <RegistryStat
          icon={<MapPinned className="h-7 w-7" strokeWidth={2.5} />}
          iconBg={BRIGHT_SOFT.amber}
          iconColor={BRIGHT.amber}
          tint="amber"
          value={formatFull(woredasReporting)}
          label="Woredas Reporting"
          note="with sown land"
          loading={loading}
        />
      </section>

      {/* Band 2 — map, crop mix, tenure */}
      <section className="grid min-h-0 flex-none grid-cols-1 gap-3 @[720px]:grid-cols-2 @[860px]:grid-cols-[2.6fr_1.75fr_1.55fr]">
        <RegistryCard
          dense
          title="Hectares Sown by Region"
          subtitle={
            loading
              ? "Loading coverage…"
              : `${formatFull(woredasReporting)} woreda${woredasReporting === 1 ? "" : "s"} reporting · click to drill down`
          }
          className="flex min-h-[260px] flex-col overflow-hidden @[860px]:min-h-0"
          bodyClassName="relative min-h-0 flex-1"
        >
          <MapWhenVisible
            fill
            legendPosition="overlay"
            className="absolute inset-0 flex flex-col"
            minHeight="100%"
            variant="registry"
            popOutTitle="Hectares Sown by Region"
            valueLabel="hectares"
            valueFormatter={(value: number) => formatCompact(value)}
            childChartKeys={CROP_CHILD_CHARTS}
            currentFilters={{
              region: filters.region !== "all" ? filters.region : undefined,
              zone: filters.zone !== "all" ? filters.zone : undefined,
              woreda: filters.woreda !== "all" ? filters.woreda : undefined,
              recordState: filters.recordState !== "all" ? filters.recordState : undefined,
            }}
            onFilterChange={(mapFilters: any) => onMapFilterChange?.(mapFilters)}
            farmerData={areaByRegion}
            geoJsonData={geoJsonData}
          />
        </RegistryCard>

        <RegistryCard
          dense
          title="Area Sown by Crop"
          subtitle="Leading commodities by hectares"
          className="flex min-h-[220px] flex-col overflow-hidden @[860px]:min-h-0"
          bodyClassName="flex min-h-0 flex-1 flex-col"
        >
          <BarList dense items={areaByCrop} unitLabel="Hectares" />
        </RegistryCard>

        <RegistryCard
          dense
          title="Land Tenure of Sown Plots"
          subtitle="Parcels by ownership type"
          className="flex min-h-[220px] flex-col overflow-hidden @[860px]:min-h-0"
          bodyClassName="flex min-h-0 flex-1 items-center"
        >
          <RegistryDonut
            ringSize={96}
            className="w-full"
            segments={tenureSegments}
            centerValue={formatCompact(tenureParcels)}
            centerLabel="Parcels"
            totalLabel="Total"
            totalValue={`${formatFull(tenureParcels)} parcels`}
          />
        </RegistryCard>
      </section>

      {/* Band 3 — top woredas, monthly area */}
      <section className="grid min-h-0 flex-none grid-cols-1 gap-3 @[860px]:grid-cols-[2fr_3.9fr]">
        <RegistryCard
          dense
          title="Top Producing Woredas"
          className="flex min-h-[200px] flex-col overflow-hidden @[860px]:min-h-0"
          bodyClassName="flex min-h-0 flex-1 flex-col"
        >
          <RankList dense items={topWoredas} nameHeader="Woreda" valueHeader="Hectares" />
        </RegistryCard>

        <RegistryCard
          dense
          title="Registered vs Owned Area by Month"
          subtitle={
            recentMonths.length
              ? `${monthLabel(recentMonths[0].period)} – ${monthLabel(recentMonths[recentMonths.length - 1].period)}`
              : undefined
          }
          actions={areaTrend.delta ? <DeltaChip delta={areaTrend.delta} /> : undefined}
          className="flex min-h-[220px] flex-col overflow-hidden @[860px]:min-h-0"
          bodyClassName="min-h-0 flex-1 px-1 pb-1 pt-1"
        >
          {timeChartData.length === 0 ? (
            <EmptyPanel message="No registrations in range" className="px-3 pb-3" />
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeChartData} margin={{ top: 4, right: 10, left: 0, bottom: 0 }} barGap={3}>
                <CartesianGrid vertical={false} stroke={REGISTRY_COLORS.line2} />
                <XAxis
                  dataKey="period"
                  tickLine={false}
                  axisLine={false}
                  interval="preserveStartEnd"
                  minTickGap={20}
                  tick={{ fontSize: 9.5, fill: REGISTRY_COLORS.muted }}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  width={34}
                  tick={{ fontSize: 9.5, fill: REGISTRY_COLORS.muted }}
                  tickFormatter={(value: number) => formatCompact(value)}
                />
                <Tooltip
                  cursor={{ fill: REGISTRY_COLORS.g50 }}
                  contentStyle={{
                    borderRadius: 10,
                    border: `1px solid ${REGISTRY_COLORS.line}`,
                    fontSize: 11,
                  }}
                  formatter={(value: any, name: any) => [`${formatFull(toNumber(value))} ha`, String(name)]}
                />
                <Legend
                  align="right"
                  verticalAlign="top"
                  height={18}
                  iconType="circle"
                  iconSize={7}
                  wrapperStyle={{ fontSize: 10, color: REGISTRY_COLORS.ink2 }}
                />
                <Bar dataKey="registered" name="Registered Area (ha)" fill={BRIGHT.blue} radius={[2, 2, 0, 0]} />
                <Bar dataKey="owned" name="Owned Area (ha)" fill={BRIGHT.amber} radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </RegistryCard>
      </section>

      {/* Band 4 — planned vs actual area, productivity, forecast */}
      <section className="grid min-h-0 flex-none grid-cols-1 gap-3 @[860px]:grid-cols-3">
        <CropChartCard
          title="Planned vs Actual Crop Area"
          subtitle="Hectares by crop"
          empty={plannedVsActual.length === 0}
          emptyMessage={panelFallback("cropPlannedVsActual", CHART_EMPTY_TEXT.plannedVsActual)}
        >
          <BarChart data={plannedVsActual} margin={{ top: 4, right: 10, left: 0, bottom: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke={REGISTRY_COLORS.line2} />
            <XAxis {...CROP_X_AXIS_PROPS} />
            <YAxis {...yAxisProps("Hectares")} />
            <Tooltip
              cursor={{ fill: REGISTRY_COLORS.g50 }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as PlannedVsActualDatum | undefined
                return (
                  <ChartTooltip
                    active={active}
                    label={row?.crop}
                    rows={
                      row
                        ? [
                            { label: "Planned area (ha)", value: formatMeasure(row.planned), color: BRIGHT.blue },
                            { label: "Area sown (ha)", value: formatMeasure(row.sown), color: BRIGHT.green },
                            { label: "Actual cultivated area (ha)", value: formatMeasure(row.cultivated), color: BRIGHT.amber },
                            { label: "Area harvested (ha)", value: formatMeasure(row.harvested), color: BRIGHT.violet },
                          ]
                        : []
                    }
                  />
                )
              }}
            />
            <Legend {...CHART_LEGEND_PROPS} />
            <Bar dataKey="planned" name="Planned area (ha)" fill={BRIGHT.blue} radius={[2, 2, 0, 0]} />
            <Bar dataKey="sown" name="Area sown (ha)" fill={BRIGHT.green} radius={[2, 2, 0, 0]} />
            <Bar dataKey="cultivated" name="Actual cultivated area (ha)" fill={BRIGHT.amber} radius={[2, 2, 0, 0]} />
            <Bar dataKey="harvested" name="Area harvested (ha)" fill={BRIGHT.violet} radius={[2, 2, 0, 0]} />
          </BarChart>
        </CropChartCard>

        <CropChartCard
          title="Productivity by Crop"
          subtitle="Quintals per hectare (qtl/ha)"
          empty={productivityByCrop.length === 0}
          emptyMessage={panelFallback("cropProductivity", CHART_EMPTY_TEXT.productivity)}
          minChartHeight={160}
          header={
            <div className="flex flex-none flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 pt-1">
              <span className="text-[11px]" style={{ color: REGISTRY_COLORS.muted }}>
                Average Productivity
              </span>
              <span className="text-[18px] font-bold leading-none" style={{ color: REGISTRY_COLORS.ink }}>
                {avgProductivityDisplay}
              </span>
              <span className="text-[10.5px]" style={{ color: REGISTRY_COLORS.muted }}>
                quintals per hectare (qtl/ha)
              </span>
            </div>
          }
        >
          <BarChart data={productivityByCrop} margin={{ top: 4, right: 10, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={REGISTRY_COLORS.line2} />
            <XAxis {...CROP_X_AXIS_PROPS} />
            <YAxis {...yAxisProps("qtl/ha")} />
            <Tooltip
              cursor={{ fill: REGISTRY_COLORS.g50 }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as ProductivityDatum | undefined
                return (
                  <ChartTooltip
                    active={active}
                    label={row?.crop}
                    rows={
                      row
                        ? [
                            { label: "Yield (qtl/ha)", value: formatFull(row.yield, 2), color: BRIGHT.green },
                            { label: "Harvested (qtl)", value: formatMeasure(row.qty) },
                            { label: "Area harvested (ha)", value: formatMeasure(row.area) },
                          ]
                        : []
                    }
                  />
                )
              }}
            />
            <Bar dataKey="yield" name="Yield (qtl/ha)" fill={BRIGHT.green} radius={[2, 2, 0, 0]} />
          </BarChart>
        </CropChartCard>

        <CropChartCard
          title="Production Forecast vs Harvested"
          subtitle="Quintals by crop"
          empty={forecastByCrop.length === 0}
          emptyMessage={panelFallback("cropForecast", CHART_EMPTY_TEXT.forecast)}
        >
          <BarChart data={forecastByCrop} margin={{ top: 4, right: 10, left: 0, bottom: 0 }} barGap={2}>
            <CartesianGrid vertical={false} stroke={REGISTRY_COLORS.line2} />
            <XAxis {...CROP_X_AXIS_PROPS} />
            <YAxis {...yAxisProps("Quintals")} />
            <Tooltip
              cursor={{ fill: REGISTRY_COLORS.g50 }}
              content={({ active, payload }) => {
                const row = payload?.[0]?.payload as ForecastDatum | undefined
                return (
                  <ChartTooltip
                    active={active}
                    label={row?.crop}
                    rows={
                      row
                        ? [
                            { label: "Forecast production (qtl)", value: formatMeasure(row.forecast), color: BRIGHT.blue },
                            { label: "Harvested so far (qtl)", value: formatMeasure(row.harvested), color: BRIGHT.green },
                            { label: "Planned area (ha)", value: formatMeasure(row.planned) },
                          ]
                        : []
                    }
                  />
                )
              }}
            />
            <Legend {...CHART_LEGEND_PROPS} />
            <Bar dataKey="forecast" name="Forecast production (qtl)" fill={BRIGHT.blue} radius={[2, 2, 0, 0]} />
            <Bar dataKey="harvested" name="Harvested so far (qtl)" fill={BRIGHT.green} radius={[2, 2, 0, 0]} />
          </BarChart>
        </CropChartCard>
      </section>

      {/* Source ribbon */}
      <div
        className="flex flex-none items-center gap-2 rounded-xl border bg-white px-4 py-1 text-[10.5px]"
        style={{ borderColor: REGISTRY_COLORS.line, color: REGISTRY_COLORS.muted }}
      >
        <Sprout className="h-3.5 w-3.5 flex-none" style={{ color: BRIGHT.green }} />
        <span className="min-w-0 flex-1 truncate">
          Boundaries: geoBoundaries gbOpen ETH ADM1/ADM3 (CC BY 4.0). Figures come from the Crop Sown Registry&apos;s active
          records for the selected filters.
        </span>
        <ExportDataButton
          filePrefix="crop-sown-registry"
          captureTargetId="dashboard-capture"
          csvSections={() => [
            { name: "Headline figures", rows: charts.cropKpis || [] },
            { name: "Hectares sown by region", rows: charts.cropAreaByRegion || [] },
            { name: "Area sown by crop", rows: charts.cropAreaByCrop || [] },
            { name: "Land tenure of sown plots", rows: charts.cropLandTenureSplit || [] },
            { name: "Top producing woredas", rows: charts.cropTopWoredas || [] },
            { name: "Sowing by month", rows: charts.cropTrendByMonth || [] },
            { name: "Planned vs actual crop area", rows: charts.cropPlannedVsActual || [] },
            { name: "Productivity by crop", rows: charts.cropProductivity || [] },
            { name: "Production forecast vs harvested", rows: charts.cropForecast || [] },
          ]}
        />
      </div>
    </div>
  )
}
