// The Reports & Statistics PDF. Same page and font as the prescription, so a department or a
// name in Arabic is drawn correctly.
import { PRIORITIES } from '../../constants/enums.js';
import { WAIT_MINUTES } from '../../constants/rules.js';
import { isolate } from '../../utils/bidiText.js';
import { dayOf } from '../../utils/day.js';
import { render } from '../clinical/clinical.pdf.js';

const capital = (word) => word[0].toUpperCase() + word.slice(1);
const duration = (seconds) => (seconds < 60 ? `${seconds} sec` : `${(seconds / 60).toFixed(1)} min`);

export function statsPdf(stats, { department, admin }) {
  const weeks = stats.visitsPerWeek;
  const seen = weeks.reduce((sum, w) => sum + PRIORITIES.reduce((n, p) => n + w[p], 0), 0);
  const percent = seen ? ((stats.overdueVisits / seen) * 100).toFixed(1) : null;
  const analysis =
    stats.averageAnalysisSeconds === null ? 'No completed analyses' : duration(stats.averageAnalysisSeconds);
  return render('Reports & Statistics', [
    ['Period', `${weeks[0].weekStart} to ${dayOf()}`],
    ['Department', department ? isolate(department.name) : 'All departments'],
    ['Exported by', isolate(admin.name)],
    [
      'Summary',
      [
        `Patients seen: ${seen}`,
        `Overdue visits: ${stats.overdueVisits}${percent === null ? '' : ` (${percent}%)`}`,
        `Average AI analysis time: ${analysis}`,
        stats.analysisCompletedPercent === null ? null : `AI analyses completed: ${stats.analysisCompletedPercent}%`,
      ]
        .filter(Boolean)
        .join('\n'),
    ],
    [
      'Visits per week by priority',
      weeks
        .map((w) => `Week of ${w.weekStart}: ${PRIORITIES.map((p) => `${capital(p)} ${w[p]}`).join(', ')}`)
        .join('\n'),
    ],
    [
      'Average wait by priority',
      PRIORITIES.map((p) => {
        const minutes = stats.averageWaitMinutes[p];
        // Critical is "immediate" as on the screen; its 5 minutes only decide what is overdue.
        const target = p === 'critical' ? 'immediate' : `${WAIT_MINUTES[p]} min`;
        return `${capital(p)}: ${minutes === undefined ? 'no waits recorded' : `${minutes} min`} (target ${target})`;
      }).join('\n'),
    ],
  ]);
}
