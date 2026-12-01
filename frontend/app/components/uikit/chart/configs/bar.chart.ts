// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { graphic } from 'echarts';
import type { BarSeriesOption } from 'echarts/types/dist/shared';
import { merge } from 'lodash-es';

import { formatByGranularity } from '~/components/shared/types/granularity';
import { formatNumber } from '~/components/shared/utils/formatter';
import { escapeHtml } from '~/components/uikit/chart/helpers/escape-html';
import { lfxColors } from '~/config/styles/colors';

import { convertDateData } from '../helpers/chart-helpers';
import {
  axisLabelFormatter,
  tooltipFormatter,
  tooltipFormatterWithData,
  tooltipLabelFormatter,
} from '../helpers/formatters';
import type { ChartData, ChartSeries, SeriesTypes } from '../types/ChartTypes';
import defaultOption from './defaults.chart';

/**
 * Create a striped pattern for bar fills with small 45-degree stripes
 * @param color - Base color for the stripes
 * @param opacity - Opacity of the stripes (default: 0.8)
 * @param stripeWidth - Width of each stripe as a percentage (default: 0.08 = 8%)
 * @returns Linear gradient object that creates a striped pattern
 */
const createStripedPattern = (color: string, opacity: number = 0.8, stripeWidth: number = 0.01) => {
  const colorStops = [];
  const lightColor = '#fff'; // `rgba(${hexToRgb(color)}, ${opacity})`;
  const darkColor = `rgba(${hexToRgb(color)}, ${opacity})`;

  // Create alternating stripes across the entire gradient
  for (let i = 0; i <= 1; i += stripeWidth * 2) {
    // Light stripe
    if (i <= 1) {
      colorStops.push({ offset: Math.min(i, 1), color: lightColor });
      colorStops.push({ offset: Math.min(i + stripeWidth, 1), color: lightColor });
    }

    // Dark stripe
    const darkStart = i + stripeWidth;
    const darkEnd = i + stripeWidth * 2;
    if (darkStart <= 1) {
      colorStops.push({ offset: Math.min(darkStart, 1), color: darkColor });
      colorStops.push({ offset: Math.min(darkEnd, 1), color: darkColor });
    }
  }

  // Ensure we end at 1.0
  const lastStop = colorStops[colorStops.length - 1];
  if (lastStop && lastStop.offset < 1) {
    colorStops.push({ offset: 1, color: lastStop.color });
  }

  // Create 45-degree diagonal gradient (0,0 to 1,1 creates perfect 45-degree angle)
  return new graphic.LinearGradient(0, 0, 1, 1, colorStops);
};

/**
 * Create predefined stripe patterns
 */
const createStripedPatterns = {
  fine: (color: string, opacity: number = 0.5) => createStripedPattern(color, opacity, 0.04), // Very fine stripes (4%)
  small: (color: string, opacity: number = 0.8) => createStripedPattern(color, opacity, 0.08), // Small stripes (8%) - default
  medium: (color: string, opacity: number = 0.8) => createStripedPattern(color, opacity, 0.12), // Medium stripes (12%)
  large: (color: string, opacity: number = 0.8) => createStripedPattern(color, opacity, 0.2), // Large stripes (20%)
};

/**
 * Convert hex color to RGB values
 * @param hex - Hex color string
 * @returns RGB values as string
 */
const hexToRgb = (hex: string): string => {
  const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  if (!result) return '0, 0, 0';

  const r = parseInt(result[1] || '0', 16);
  const g = parseInt(result[2] || '0', 16);
  const b = parseInt(result[3] || '0', 16);

  return `${r}, ${g}, ${b}`;
};

const defaultBarOption: ECOption = {
  ...defaultOption,
  grid: {
    top: '10%',
    bottom: '14%',
    right: '5%',
  },
  xAxis: {
    ...defaultOption.xAxis,
    axisLabel: {
      ...defaultOption.xAxis.axisLabel,
    },
  },
  tooltip: {
    trigger: 'axis',
    axisPointer: {
      type: 'shadow',
      label: {
        formatter: tooltipLabelFormatter,
      },
    },
    formatter: tooltipFormatter,
  },
  // hiding legend for now since there isn't any on the designs
  legend: {
    show: false,
    orient: 'horizontal',
    left: 'center',
    bottom: 0,
    itemWidth: 15,
    itemHeight: 15,
    itemGap: 40,
    textStyle: {
      fontSize: 12,
      fontWeight: 'normal',
      color: lfxColors.black,
      fontFamily: 'Inter',
    },
  },
};

/**
 * Build series for the chart. The series is where the data is added to the chart.
 * @param series - Series
 * @param data - Data
 * @returns Series
 */
export const buildSeriesWithStyle = (
  series: ChartSeries[],
  data: ChartData[],
): SeriesTypes[] | undefined =>
  series.length > 0
    ? series.map(
        (series: ChartSeries) =>
          ({
            type: series.type,
            name: series.name,
            yAxisIndex: series.yAxisIndex,
            dataIndex: series.dataIndex,
            data:
              data.map((item: ChartData) => {
                return {
                  value: item.values[series.dataIndex],
                  ...getDataItemStyle(item.isIncomplete, series.color),
                };
              }) || [],
          }) as SeriesTypes,
      )
    : undefined;

export const defaultSeriesBarStyle = {
  barMaxWidth: 32,
  barGap: '30%',
  barCategoryGap: '60%',
  itemStyle: {
    borderRadius: [2, 2, 2, 2],
    borderWidth: 1,
  },
};

const getDefaultSeriesStyle = (useStripedPattern: boolean = false): BarSeriesOption => ({
  color: useStripedPattern
    ? createStripedPatterns.fine(lfxColors.brand[500])
    : lfxColors.brand[500],
  // barWidth: '60%',
  ...defaultSeriesBarStyle,
});

const getDataItemStyle = (
  useStripedPattern: boolean = false,
  color: string = lfxColors.brand[500],
): BarSeriesOption => ({
  itemStyle: {
    color: useStripedPattern ? createStripedPatterns.fine(color) : color,
    borderRadius: [2, 2, 2, 2],
    borderWidth: 1,
  },
});

/**
 * Apply series style to the chart. This function takes in the default series style and the series
 * and returns the series with the style applied.
 * @param chartSeries - Chart series
 * @param series - Series
 * @param useStripedPattern - Whether to use striped patterns (default: false)
 * @returns Series
 */
const applySeriesStyle = (
  chartSeries: ChartSeries[],
  series: SeriesTypes[] | undefined,
  useStripedPattern: boolean = false,
): SeriesTypes[] => {
  if (!series) return [];

  return series.map((seriesItem: SeriesTypes) => {
    const baseStyle: BarSeriesOption = {
      ...getDefaultSeriesStyle(useStripedPattern),
      ...(seriesItem as BarSeriesOption),
    };

    return baseStyle as SeriesTypes;
  });
};

/**
 * Get bar chart config. This function takes in the data and series and returns the chart config.
 * @param data - Data
 * @param series - Series
 * @param granularity - Time granularity for axis formatting
 * @param useStripedPattern - Whether to use striped patterns for bar fills (default: false)
 * @param decimals - Number of decimal places to show in tooltip values (default: 0)
 * @returns Chart config
 */
export const getBarChartConfig = (
  data: ChartData[],
  series: ChartSeries[],
  granularity: string,
  useStripedPattern: boolean = false,
  decimals: number = 0,
): ECOption => {
  const axisLabelFormat =
    formatByGranularity[granularity as keyof typeof formatByGranularity] || 'MMM yyyy';

  const xAxis = {
    ...defaultBarOption.xAxis,
    data: convertDateData(data) ?? [],
    axisLabel: {
      ...defaultBarOption.xAxis.axisLabel,
      formatter: axisLabelFormatter(axisLabelFormat),
    },
  };
  const tooltip = merge({}, defaultBarOption.tooltip, {
    formatter: tooltipFormatterWithData(data, granularity, series, decimals),
  });

  const styledSeries = applySeriesStyle(
    series,
    buildSeriesWithStyle(series, data),
    useStripedPattern,
  );

  return merge({}, defaultBarOption, {
    xAxis,
    series: styledSeries,
    tooltip,
  });
};

/**
 * Get bar chart config stacked. This function takes in the data and series and returns the chart config.
 * @param data - Data
 * @param series - Series
 * @param granularity - Time granularity for axis formatting
 * @param overrideConfig - Additional config to merge
 * @param useStripedPattern - Whether to use striped patterns for bar fills (default: false)
 * @param decimals - Number of decimal places to show in tooltip values (default: 0)
 * @returns Chart config
 */
export const getBarChartConfigStacked = (
  data: ChartData[],
  series: ChartSeries[],
  granularity: string,
  overrideConfig?: Partial<ECOption>,
  useStripedPattern: boolean = false,
  decimals: number = 0,
  // reuse the same function as the custom config but with the stack option
): ECOption =>
  getBarChartConfigCustom(
    data,
    series,
    {
      stack: 'stack',
      itemStyle: {
        borderRadius: [2, 2, 2, 2],
        borderWidth: 1,
        borderColor: '#fff',
      },
    },
    granularity,
    overrideConfig,
    undefined,
    useStripedPattern,
    decimals,
  );

export const getBarChartConfigStackAndLine = (
  data: ChartData[],
  series: ChartSeries[],
  granularity: string,
  overrideConfig?: Partial<ECOption>,
  useStripedPattern: boolean = false,
  decimals: number = 0,
  // reuse the same function as the custom config but with the stack option
): ECOption =>
  getBarChartConfigCustom(
    data,
    series,
    {
      stack: 'stack',
      itemStyle: {
        borderRadius: [2, 2, 2, 2],
        borderWidth: 1,
        borderColor: '#fff',
      },
    },
    granularity,
    overrideConfig,
    {
      smooth: true,
      showSymbol: false,
    },
    useStripedPattern,
    decimals,
  );

/**
 * Get bar chart config custom. This can be used to add custom styles to the chart.
 * or override the default styles.
 * @param data - Data
 * @param series - Series
 * @param customStyle - Custom series style (bar chart)
 * @param lineStyle - Custom line style (line chart)
 * @param decimals - Number of decimal places to show in tooltip values (default: 0)
 * @returns Chart config
 */
export const getBarChartConfigCustom = (
  data: ChartData[],
  series: ChartSeries[],
  customStyle: Partial<SeriesTypes>,
  granularity: string,
  overrideConfig?: Partial<ECOption>,
  lineStyle?: Partial<SeriesTypes>,
  useStripedPattern: boolean = false,
  decimals: number = 0,
): ECOption => {
  const axisLabelFormat =
    formatByGranularity[granularity as keyof typeof formatByGranularity] || 'MMM yyyy';

  const xAxis = {
    ...defaultBarOption.xAxis,
    data: convertDateData(data) ?? [],
    axisLabel: {
      ...defaultBarOption.xAxis.axisLabel,
      formatter: axisLabelFormatter(axisLabelFormat),
    },
  };
  const tooltip = merge({}, defaultBarOption.tooltip, {
    formatter: tooltipFormatterWithData(data, granularity, series, decimals),
  });

  const styledSeries = applySeriesStyle(
    series,
    buildSeriesWithStyle(series, data),
    useStripedPattern,
  ).map(
    (seriesItem) =>
      ({
        ...seriesItem,
        ...(seriesItem.type === 'bar' ? customStyle : lineStyle),
      }) as BarSeriesOption,
  );

  return merge(
    {},
    {
      ...defaultBarOption,
      xAxis,
      series: styledSeries,
      tooltip,
    },
    overrideConfig,
  );
};

export interface HorizontalBarData {
  category: string;
  value: number;
}

/**
 * Get horizontal bar chart config. This creates a bar chart where bars extend horizontally.
 * The yAxis displays categories and xAxis displays values.
 * @param data - Array of category-value pairs
 * @param color - Bar color (default: accent-500)
 * @param overrideConfig - Additional config to merge
 * @returns Chart config
 */
export const getHorizontalBarChartConfig = (
  data: HorizontalBarData[],
  color: string = lfxColors.accent[500],
  overrideConfig?: Partial<ECOption>,
): ECOption => {
  const categories = data.map((item) => item.category);
  const values = data.map((item) => item.value);

  const baseConfig: ECOption = {
    grid: {
      left: 120,
      right: '5%',
      top: 0,
      bottom: 0,
      containLabel: false,
    },
    xAxis: {
      type: 'value',
      axisLabel: {
        fontSize: 10,
        fontWeight: 'normal',
        color: lfxColors.neutral[400],
      },
      axisLine: {
        show: false,
      },
      splitLine: {
        lineStyle: {
          type: 'solid',
          color: lfxColors.neutral[200],
        },
      },
      axisTick: { show: false },
    },
    yAxis: {
      type: 'category',
      data: categories,
      inverse: true,
      axisLabel: {
        fontSize: 14,
        fontWeight: 500,
        color: lfxColors.neutral[900],
        align: 'left',
        width: 120,
        margin: 120,
        overflow: 'truncate',
      },
      axisLine: {
        show: false,
      },
      axisTick: { show: false },
    },
    tooltip: {
      trigger: 'axis',
      axisPointer: {
        type: 'shadow',
      },
      formatter: (params: unknown) => {
        const paramArray = params as Array<{ name: string; value: number }>;
        if (!paramArray || paramArray.length === 0) return '';
        const item = paramArray[0];
        if (!item) return '';
        return `${escapeHtml(item.name)}: ${formatNumber(item.value)}`;
      },
    },
    series: [
      {
        type: 'bar',
        data: values,
        barMaxWidth: 8,
        itemStyle: {
          color,
          borderRadius: [10, 10, 10, 10],
        },
      },
    ],
  };

  return overrideConfig ? merge({}, baseConfig, overrideConfig) : baseConfig;
};
