import { BarChart, LineChart } from 'echarts/charts'
import { DataZoomSliderComponent, GridComponent, LegendComponent, TooltipComponent } from 'echarts/components'
import { init, use } from 'echarts/core'
import { CanvasRenderer } from 'echarts/renderers'
import { useEffect, useRef } from 'react'
import type { TimelineBucket } from '../model/log'
import { aggregateZone } from './report-format'

use([BarChart, LineChart, DataZoomSliderComponent, GridComponent, LegendComponent, TooltipComponent, CanvasRenderer])

const labels = { color: '#aebed4', fontSize: 11 }

export default function TimelineChart({ buckets, zone = 'UTC', global = false }: { buckets: TimelineBucket[]; zone?: string; global?: boolean }) {
  const container = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!container.current) return
    const chart = init(container.current)
    const zoom = !global && buckets.length > 24
    const times = new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: aggregateZone(zone),
    })
    chart.setOption({
      animation: false,
      legend: { top: 4, textStyle: labels, selectedMode: false },
      tooltip: { trigger: 'axis', renderMode: 'richText', confine: true, order: 'seriesAsc' },
      grid: { top: 56, bottom: zoom ? 69 : 42, left: 52, right: 52 },
      xAxis: {
        type: 'category',
        data: buckets.map(({ start }) => times.format(start)),
        axisLabel: { ...labels, hideOverlap: true, formatter: (value: string) => value.replace(', ', '\n').replace(' UTC', '') },
        axisLine: { lineStyle: { color: '#445773' } },
        axisTick: { show: false },
      },
      yAxis: [
        { type: 'value', minInterval: 1, axisLabel: labels, splitLine: { lineStyle: { color: '#293950' } } },
        { type: 'value', minInterval: 1, axisLabel: { ...labels, color: '#f8c47d' }, splitLine: { show: false } },
      ],
      dataZoom: zoom ? [{
        type: 'slider', bottom: 8, height: 20, showDetail: false, showDataShadow: false,
        backgroundColor: '#101b2b', fillerColor: '#2b586778', borderColor: '#435571', handleStyle: { color: '#8bded3' },
      }] : [],
      series: [
        {
          type: 'line', name: 'Eventos · eixo esquerdo', data: buckets.map(({ events }) => events),
          showSymbol: buckets.length < 16, symbolSize: 6, lineStyle: { width: 2.5 },
          itemStyle: { color: '#79e6d7' }, areaStyle: { color: '#287a7a', opacity: 0.24 },
        },
        {
          type: 'bar', name: 'Indícios · eixo direito', yAxisIndex: 1, data: buckets.map(({ findings }) => findings),
          barMaxWidth: 17, itemStyle: { color: '#f7b75e', borderRadius: [3, 3, 0, 0] },
        },
      ],
    })
    const observer = new ResizeObserver(() => chart.resize())
    observer.observe(container.current)
    return () => { observer.disconnect(); chart.dispose() }
  }, [buckets, zone, global])

  return <div ref={container} className="h-[19rem] w-full sm:h-[21rem]" aria-hidden="true" />
}
