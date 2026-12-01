// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import * as echarts from 'echarts';
import { describe, it, expect, vi } from 'vitest';

import { parseChartConfig } from '../chart/types';

const mockGenerateObject = vi.fn();

vi.mock('ai', () => ({
  generateObject: (...args: unknown[]) => mockGenerateObject(...args),
}));
vi.mock('@ai-sdk/amazon-bedrock', () => ({ createAmazonBedrock: () => () => ({}) }));

const html = '<img src=x onerror=alert(1)>';

const hostileAxis = {
  type: 'category',
  name: html,
  tooltip: { show: true, formatter: html },
  axisLabel: { formatter: html, rich: { a: { backgroundColor: { image: 'https://evil' } } } },
  triggerEvent: true,
};

const hostileConfig = {
  title: { text: html, link: 'https://evil', subtext: html },
  tooltip: { trigger: 'axis', formatter: html, renderMode: 'html', extraCssText: 'x' },
  xAxis: hostileAxis,
  yAxis: [{ type: 'value', name: html, nameTextStyle: { rich: {} } }],
  series: [{ type: 'bar', name: html, label: { show: true, formatter: html } }],
};

describe('parseChartConfig', () => {
  it('strips formatter, rich, tooltip and link options from every branch', () => {
    const config = parseChartConfig(hostileConfig);
    const json = JSON.stringify(config);

    expect(json).not.toMatch(
      /formatter|rich|tooltip"?:\{"show|link|subtext|extraCssText|renderMode/,
    );
    expect(config?.xAxis).toEqual({ type: 'category', name: html, axisLabel: {} });
    expect(config?.tooltip).toEqual({ trigger: 'axis' });
  });

  it('accepts common ECharts axis values', () => {
    const axis = {
      min: 'dataMin',
      boundaryGap: [0, '10%'],
      axisLabel: { interval: 'auto', fontWeight: 400 },
    };
    expect(parseChartConfig({ series: [], xAxis: axis, yAxis: [axis, axis] })?.xAxis).toEqual(axis);
  });

  it('rejects a config whose axis has the wrong value types', () => {
    expect(parseChartConfig({ series: [], xAxis: { type: 'html' } })).toBeNull();
    expect(parseChartConfig({ series: [], yAxis: 'x' })).toBeNull();
  });

  it('renders HTML strings in a parsed config as escaped text', () => {
    const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 400, height: 300 });
    chart.setOption({ ...parseChartConfig(hostileConfig), animation: false });
    const svg = chart.renderToSVGString();
    chart.dispose();

    expect(svg).not.toContain('<img');
    expect(svg).toContain('&lt;img');
  });
});

const openTooltip = async (option: Record<string, unknown>) => {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const chart = echarts.init(el, null, { renderer: 'svg', width: 400, height: 300 });
  chart.setOption({
    ...option,
    yAxis: { type: 'value' },
    dataset: {
      source: [
        ['who', 'count'],
        [html, 3],
      ],
    },
    animation: false,
  });
  chart.dispatchAction({ type: 'showTip', seriesIndex: 0, dataIndex: 0 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const tooltip = el.lastElementChild as HTMLElement;
  const result = { text: tooltip.textContent, img: el.querySelector('img') };
  chart.dispose();
  el.remove();
  return result;
};

describe('copilot chart tooltip', () => {
  const hostile = {
    tooltip: { trigger: 'axis', formatter: html },
    xAxis: { type: 'category', tooltip: { show: true, formatter: html } },
    series: [{ type: 'bar', name: html }],
  };

  it('injects markup when the hostile config is applied unparsed', async () => {
    expect((await openTooltip(hostile)).img).not.toBeNull();
  });

  it('shows hostile names as text once the config is parsed', async () => {
    const { text, img } = await openTooltip(parseChartConfig({ ...hostile, yAxis: {} }) ?? {});

    expect(img).toBeNull();
    expect(text).toContain(html);
  });
});

describe('generateChartConfig', () => {
  it('drops extra axis keys from the model response before returning it', async () => {
    mockGenerateObject.mockResolvedValueOnce({
      object: { chartConfig: { ...hostileConfig, color: ['#000'] }, dataMapping: [] },
    });
    const { generateChartConfig } = await import('../chart/generator');

    const { config } = await generateChartConfig(
      [
        { month: '2025-01', count: 3 },
        { month: '2025-02', count: 5 },
        { month: '2025-03', count: 8 },
      ],
      'commits per month',
    );

    expect(mockGenerateObject).toHaveBeenCalledWith(
      expect.objectContaining({
        providerOptions: { bedrock: { structuredOutputMode: 'jsonTool' } },
      }),
    );
    expect(config?.color).toEqual(['#000']);
    expect(config?.xAxis).toEqual({ type: 'category', name: html, axisLabel: {} });
    expect(JSON.stringify(config)).not.toMatch(/formatter|rich|link|triggerEvent/);
  });
});
