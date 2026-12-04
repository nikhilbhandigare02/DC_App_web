import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { getVitals, saveVitals, type VitalItem } from '../../api/vitalApi';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { PageHeader } from '../../components/ui/PageHeader';
import { IconCloudOff, IconRefresh } from '../../components/icons';
import { toast } from '../../lib/toast';

interface Group {
  title: string;
  ids: number[];
}

/**
 * Section of each known `vital_mast_id`. The master has no section column, so the known ids are
 * grouped here; any question not listed (e.g. one added later in the backend) lands in "Other
 * Details" — it is still shown, as a text field. Questions keep the master's order.
 */
const GROUPS: Group[] = [
  { title: 'Identification', ids: [1, 2, 3, 4, 5, 23, 24, 25, 26] },
  { title: 'Body Measurements', ids: [6, 7, 8, 9, 12, 21, 27, 28] },
  { title: 'Pulse & Respiration', ids: [10, 13, 14, 22] },
  { title: 'Blood Pressure', ids: [11, 15, 16, 17, 18, 19, 20, 29, 30, 31] },
  { title: 'Pulse Readings', ids: [32, 33, 34] },
];

const INPUT_CLASS =
  'w-full rounded-md border border-divider bg-surface px-2.5 py-2 text-sm text-text-primary placeholder:text-text-tertiary transition-all duration-150 focus:border-accent focus:outline-none focus:shadow-[0_0_0_3px_rgba(14,165,174,0.15)]';

/** `vital_mast_id` of "Date of Birth" — picked from a calendar, stored as `dd-MM-yyyy` (same as the mobile app). */
const DOB_ID = 2;

/** Stored `dd-MM-yyyy` <-> the `yyyy-MM-dd` an `<input type="date">` uses. */
function toInputDate(stored: string): string {
  const m = /^(\d{2})-(\d{2})-(\d{4})$/.exec(stored);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}
function fromInputDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : '';
}

/** The master keeps a trailing ":" on some questions — drop it for the field label. */
const labelOf = (question: string) => question.replace(/\s*:\s*$/, '');

/**
 * The vitals form of an appointment (port of `vitals_form_screen.dart`). Every active question of
 * `tbl_vital_master` is shown, in master order, as its own text field — so a question added in the
 * backend appears here automatically, with no app change. One Save button stores only the answers
 * that changed.
 */
export function VitalsFormPage() {
  const navigate = useNavigate();
  const { appointmentId: appointmentParam } = useParams<{ appointmentId: string }>();
  const [searchParams] = useSearchParams();
  const appointmentId = Number(appointmentParam);
  const caseId = Number(searchParams.get('caseId')) || 0;
  const clientName = searchParams.get('name') ?? '';

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Question order as returned by the master. */
  const [items, setItems] = useState<VitalItem[]>([]);
  const [values, setValues] = useState<Record<number, string>>({});
  /** Answers as saved on the server — only fields that changed (or were cleared) are sent on Save. */
  const [saved, setSaved] = useState<Record<number, string>>({});
  /** Sections currently open (`null` = nothing touched yet, so only the first one) and those finished. */
  const [openTitles, setOpenTitles] = useState<Set<string> | null>(null);
  const [completed, setCompleted] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!Number.isFinite(appointmentId) || appointmentId <= 0) {
      setLoading(false);
      setError('This appointment has no valid id.');
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await getVitals();
      const answers: Record<number, string> = {};
      for (const item of list) answers[item.id] = item.answer;
      setItems(list);
      setValues(answers);
      setSaved(answers);
      setOpenTitles(null);
      setCompleted(new Set());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the vitals form.');
    } finally {
      setLoading(false);
    }
  }, [appointmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  const sections = useMemo(() => {
    const listed = new Set(GROUPS.flatMap((g) => g.ids));
    return [
      ...GROUPS.map((g) => ({ title: g.title, items: items.filter((i) => g.ids.includes(i.id)) })),
      { title: 'Other Details', items: items.filter((i) => !listed.has(i.id)) },
    ].filter((section) => section.items.length > 0);
  }, [items]);

  /**
   * Sections currently open (`null` = nothing touched yet, so only the first one) and those already
   * finished (every field filled). A section that becomes complete closes itself and the next
   * unfinished one opens — checked when a field loses focus, so a section never collapses while its
   * last field is still being typed in.
   */
  const open = openTitles ?? new Set(sections.slice(0, 1).map((s) => s.title));

  const isDone = (section: { items: VitalItem[] }) =>
    section.items.every((i) => (values[i.id] ?? '').trim() !== '');

  function advance() {
    const nowComplete = new Set(sections.filter(isDone).map((s) => s.title));
    const newly = sections.filter((s) => nowComplete.has(s.title) && !completed.has(s.title));
    setCompleted(nowComplete);
    if (newly.length === 0) return;
    const next = new Set(open);
    for (const done of newly) {
      next.delete(done.title);
      const at = sections.indexOf(done);
      const order = [...sections.slice(at + 1), ...sections.slice(0, at)];
      const target = order.find((s) => !nowComplete.has(s.title));
      if (target) next.add(target.title);
    }
    setOpenTitles(next);
  }

  function toggle(title: string) {
    const next = new Set(open);
    if (!next.delete(title)) next.add(title);
    setOpenTitles(next);
  }

  const total = items.length;
  const filled = items.filter((item) => (values[item.id] ?? '').trim() !== '').length;
  const progress = total === 0 ? 0 : Math.round((filled / total) * 100);
  const changed = useMemo(
    () => items.filter((item) => (values[item.id] ?? '').trim() !== (saved[item.id] ?? '')),
    [items, values, saved],
  );
  const dirty = changed.length > 0;

  // Warn on tab close / reload while there are unsaved answers.
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  function goBack() {
    if (dirty && !window.confirm('You have vitals that are not saved yet. Discard them?')) return;
    navigate(-1);
  }

  async function handleSave() {
    if (saving) return;
    if (!dirty) {
      toast.success('Nothing new to save');
      return;
    }
    const answers: Record<number, string> = {};
    for (const item of changed) answers[item.id] = (values[item.id] ?? '').trim();

    setSaving(true);
    try {
      await saveVitals({ caseId, appointmentId, answers });
      setSaved((prev) => ({ ...prev, ...answers }));
      toast.success('Vitals saved successfully');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not save the vitals.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <PageHeader
        title="Vitals"
        description="Fill in what applies — every field is optional, and you can save and come back later."
        actions={
          <Button variant="secondary" onClick={goBack}>
            Back
          </Button>
        }
      />

      {loading ? (
        <div className="flex justify-center py-16">
          <span className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : error ? (
        <Card className="flex flex-col items-center gap-3 py-10 text-center">
          <IconCloudOff size={36} className="text-text-tertiary" />
          <p className="text-sm text-text-secondary">{error}</p>
          <Button icon={<IconRefresh size={16} />} onClick={() => void load()}>
            Try again
          </Button>
        </Card>
      ) : (
        <div className="flex flex-col gap-4">
          <Card>
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-appointment-accent to-appointment-accent/70 text-[13px] font-bold text-white">
                {clientName.trim() ? clientName.trim()[0].toUpperCase() : '?'}
              </span>
              <div className="min-w-0">
                <p className="truncate text-[14px] font-semibold text-text-primary">{clientName || 'Client'}</p>
                <p className="text-[11px] text-text-tertiary">
                  Case {caseId || '—'} · Appointment {appointmentId}
                </p>
              </div>
            </div>
            <div className="mt-4 flex items-center gap-3">
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-variant">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${progress >= 100 ? 'bg-success' : 'bg-appointment-accent'}`}
                  style={{ width: `${progress}%` }}
                />
              </div>
              <span className="text-xs font-semibold text-text-secondary">
                {filled} / {total} filled
              </span>
            </div>
          </Card>

          {items.length === 0 ? (
            <Card>
              <p className="text-sm text-text-tertiary">No vital questions are available right now.</p>
            </Card>
          ) : null}

          {sections.map((section) => {
            const done = section.items.filter((i) => (values[i.id] ?? '').trim() !== '').length;
            const complete = done === section.items.length;
            const isOpen = open.has(section.title);
            return (
              <Card key={section.title} accentTop>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => toggle(section.title)}
                  className="flex w-full items-center justify-between gap-2 text-left"
                >
                  <h2 className="text-[13px] font-bold uppercase tracking-wide text-primary">{section.title}</h2>
                  <span className="flex items-center gap-2">
                    <span className={`text-[11px] font-semibold ${complete ? 'text-success' : 'text-text-tertiary'}`}>
                      {complete ? '✓ Done' : `${done} / ${section.items.length}`}
                    </span>
                    <span
                      className={`inline-block text-text-secondary transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
                    >
                      ▾
                    </span>
                  </span>
                </button>
                {isOpen ? (
                  <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
                    {section.items.map((item) => (
                      <label key={item.id} className="block min-w-0">
                        <span className="mb-1.5 block text-[13px] font-semibold text-text-primary">
                          {labelOf(item.question)}
                        </span>
                        {item.id === DOB_ID ? (
                          <input
                            type="date"
                            value={toInputDate(values[item.id] ?? '')}
                            max={new Date().toISOString().slice(0, 10)}
                            onChange={(e) =>
                              setValues((prev) => ({ ...prev, [item.id]: fromInputDate(e.target.value) }))
                            }
                            onBlur={advance}
                            className={INPUT_CLASS}
                          />
                        ) : (
                          <input
                            type="text"
                            maxLength={500}
                            value={values[item.id] ?? ''}
                            placeholder="Enter value"
                            onChange={(e) => setValues((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            onBlur={advance}
                            className={INPUT_CLASS}
                          />
                        )}
                      </label>
                    ))}
                  </div>
                ) : null}
              </Card>
            );
          })}
        </div>
      )}

      {!loading && !error ? (
        <div className="sticky bottom-0 -mx-1 mt-5 flex items-center justify-between gap-3 border-t border-divider bg-surface/95 px-4 py-3 backdrop-blur">
          <span className={`text-xs font-semibold ${dirty ? 'text-warning' : 'text-success'}`}>
            {dirty ? 'Unsaved changes' : 'All changes saved'}
          </span>
          <Button isLoading={saving} onClick={() => void handleSave()}>
            {saving ? 'Saving…' : 'Save Vitals'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
