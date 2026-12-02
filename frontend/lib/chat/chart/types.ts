// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { z } from 'zod';

export type Result = Record<string, string | number>;

// ECharts series type schema
const echartsSeriesSchema = z.object({
  type: z.enum(['bar', 'line', 'pie']),
  seriesLayoutBy: z.enum(['row', 'column']).optional(),
  xAxisIndex: z.number().optional(),
  yAxisIndex: z.number().optional(),
  name: z.string().optional(),
  data: z
    .array(
      z.union([
        z.number(),
        z.object({
          name: z.string(),
          value: z.number(),
        }),
      ]),
    )
    .optional(),
  stack: z.string().optional(),
  areaStyle: z.object({}).optional(), // For area charts (line with areaStyle)
  color: z.string().optional(),
  emphasis: z
    .object({
      focus: z.enum(['series', 'self']).optional(),
    })
    .optional(),
});

const axisTextStyleSchema = {
  fontSize: z.number().optional(),
  fontWeight: z.union([z.string(), z.number()]).optional(),
  color: z.string().optional(),
  fontFamily: z.string().optional(),
};

// Closed allow-list: no formatter, rich, tooltip or link options reach the client.
const axisSchema = z.object({
  type: z.enum(['category', 'value', 'time', 'log']).optional(),
  show: z.boolean().optional(),
  name: z.string().optional(),
  nameLocation: z.enum(['start', 'middle', 'center', 'end']).optional(),
  nameGap: z.number().optional(),
  position: z.enum(['left', 'right', 'top', 'bottom']).optional(),
  inverse: z.boolean().optional(),
  alignTicks: z.boolean().optional(),
  boundaryGap: z.union([z.boolean(), z.array(z.union([z.string(), z.number()])).max(2)]).optional(),
  min: z.union([z.number(), z.string()]).optional(),
  max: z.union([z.number(), z.string()]).optional(),
  scale: z.boolean().optional(),
  data: z.array(z.union([z.string(), z.number()])).optional(),
  axisLabel: z
    .object({
      show: z.boolean().optional(),
      rotate: z.number().optional(),
      interval: z.union([z.number(), z.string()]).optional(),
      ...axisTextStyleSchema,
    })
    .optional(),
  axisLine: z.object({ show: z.boolean().optional() }).optional(),
  axisTick: z.object({ show: z.boolean().optional() }).optional(),
  splitLine: z
    .object({
      show: z.boolean().optional(),
      showMinLine: z.boolean().optional(),
      lineStyle: z.object({ type: z.enum(['solid', 'dashed', 'dotted']).optional() }).optional(),
    })
    .optional(),
});

const axesSchema = z.union([axisSchema, z.array(axisSchema).max(2)]).optional();

// ECharts configuration schema
export const configSchema = z.object({
  title: z
    .object({
      text: z.string(),
      left: z.string().optional(),
      top: z.string().optional(),
      textStyle: z
        .object({
          fontSize: z.number().optional(),
          fontWeight: z.string().optional(),
          color: z.string().optional(),
          fontFamily: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  dataset: z
    .object({
      source: z.array(z.array(z.union([z.string(), z.number()]))).optional(),
    })
    .optional(),
  tooltip: z
    .object({
      trigger: z.enum(['item', 'axis']),
      axisPointer: z
        .object({
          type: z.enum(['shadow', 'line', 'cross']).optional(),
        })
        .optional(),
    })
    .optional(),
  legend: z
    .object({
      show: z.boolean().optional(),
      data: z.array(z.string()).optional(),
      orient: z.enum(['horizontal', 'vertical']).optional(),
      left: z.union([z.string(), z.number()]).optional(),
      top: z.union([z.string(), z.number()]).optional(),
      right: z.union([z.string(), z.number()]).optional(),
      bottom: z.union([z.string(), z.number()]).optional(),
      itemWidth: z.number().optional(),
      itemHeight: z.number().optional(),
      itemGap: z.number().optional(),
      textStyle: z
        .object({
          fontSize: z.number().optional(),
          fontWeight: z.string().optional(),
          color: z.string().optional(),
          fontFamily: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  grid: z
    .object({
      left: z.string().optional(),
      right: z.string().optional(),
      bottom: z.string().optional(),
      top: z.string().optional(),
      containLabel: z.boolean().optional(),
    })
    .optional(),
  xAxis: axesSchema,
  yAxis: axesSchema,
  series: z.array(echartsSeriesSchema),
  color: z.array(z.string()).optional(),
  backgroundColor: z.string().optional(),
  animation: z.boolean().optional(),
  animationDuration: z.number().optional(),
});

const dataMappingSchema = z.object({
  originalFieldName: z.string(),
  indexInDataset: z.number(),
  convertedFieldName: z.string(),
  dateConversion: z.string().optional(),
});

export const outputSchema = z.object({
  chartConfig: configSchema,
  dataMapping: dataMappingSchema.array(),
});

export type Config = z.infer<typeof configSchema>;

// Colour and font values end up in inline CSS (ECharts tooltip), so only plain values pass.
const COLOR =
  /^(#[0-9a-f]{3,4}|#[0-9a-f]{6}|#[0-9a-f]{8}|(rgb|hsl)a?\(\s*-?[\d.]+%?(\s*,\s*-?[\d.]+%?){2,3}\s*\)|[a-z]{3,20})$/i;
const FONT_FAMILY = /^[A-Za-z0-9 ,-]{1,100}$/;
const FONT_WEIGHT = /^(normal|bold|bolder|lighter|[1-9]00)$/;

const isColor = (value: unknown) => typeof value === 'string' && COLOR.test(value);

const cleanTextStyle = (style?: {
  color?: string;
  fontFamily?: string;
  fontWeight?: string | number;
}) => {
  if (!style) return;
  if (style.color !== undefined && !isColor(style.color)) delete style.color;
  if (style.fontFamily !== undefined && !FONT_FAMILY.test(style.fontFamily))
    delete style.fontFamily;
  if (typeof style.fontWeight === 'string' && !FONT_WEIGHT.test(style.fontWeight)) {
    delete style.fontWeight;
  }
};

/**
 * Drops colour and font values that aren't plain CSS values; an invalid palette falls back
 * to the default one.
 */
export const sanitizeChartStyle = <T extends Config>(config: T): T => {
  const clean = structuredClone(config);
  if (clean.color && !clean.color.every(isColor)) delete clean.color;
  if (clean.backgroundColor !== undefined && !isColor(clean.backgroundColor)) {
    delete clean.backgroundColor;
  }
  for (const series of clean.series) {
    if (series.color !== undefined && !isColor(series.color)) delete series.color;
  }
  cleanTextStyle(clean.title?.textStyle);
  cleanTextStyle(clean.legend?.textStyle);
  for (const axes of [clean.xAxis, clean.yAxis]) {
    for (const axis of Array.isArray(axes) ? axes : axes ? [axes] : []) {
      cleanTextStyle(axis.axisLabel);
    }
  }
  return clean;
};

// Keeps only allow-listed keys and plain style values; anything that fails is not rendered.
export const parseChartConfig = (raw: unknown): Config | null => {
  const parsed = configSchema.safeParse(raw);
  return parsed.success ? sanitizeChartStyle(parsed.data) : null;
};
export type AxisConfig = z.infer<typeof axisSchema>;
export type EChartsSeriesConfig = z.infer<typeof echartsSeriesSchema>;
export type DataMapping = z.infer<typeof dataMappingSchema>;
