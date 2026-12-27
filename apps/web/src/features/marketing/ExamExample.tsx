import * as React from 'react';
import { Circle, CircleCheck, GraduationCap, NotebookPen } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { FieldSet, FieldLegend } from '@/components/ui/field';
import { InputControl } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs';

const text = {
  id: {
    title: 'Satu soal, dua sudut pandang',
    instruction: 'Coba jawab sebagai siswa. Lalu pilih Guru untuk memeriksa hasilnya.',
    role: 'Pilih tampilan contoh',
    student: 'Siswa',
    teacher: 'Guru',
    demo: 'Contoh soal',
    summary: 'Contoh penilaian',
    prompt: 'Berapa panjang sisi miring segitiga ini?',
    diagram: 'Segitiga siku-siku dengan alas 4 cm dan tinggi 3 cm.',
    answer: 'Jawaban siswa',
    key: 'Kunci jawaban',
    empty: 'Belum dijawab',
    match: 'Sesuai kunci',
    different: 'Belum tepat',
    math: '3² + 4² = 25. Akar kuadrat dari 25 adalah 5, jadi sisi miringnya 5 cm.',
    note: 'Jawaban contoh hanya ada di halaman ini.',
  },
  en: {
    title: 'One question, two perspectives',
    instruction: 'Pick an answer as a student. Then select Teacher to review it.',
    role: 'Choose a sample view',
    student: 'Student',
    teacher: 'Teacher',
    demo: 'Sample question',
    summary: 'Sample review',
    prompt: 'How long is the hypotenuse of this triangle?',
    diagram: 'A right triangle with a base of 4 cm and a height of 3 cm.',
    answer: 'Student answer',
    key: 'Answer key',
    empty: 'No answer yet',
    match: 'Correct',
    different: 'Not quite',
    math: '3² + 4² = 25. The square root of 25 is 5, so the hypotenuse is 5 cm.',
    note: 'Your sample answer stays on this page.',
  },
};

export function ExamExample({ locale }: { locale: 'id' | 'en' }) {
  const [answer, setAnswer] = React.useState<number>();
  const t = text[locale];
  return (
    <Tabs defaultValue="student" className="exam-example">
      <div className="example-copy">
        <h2>{t.title}</h2>
        <p>{t.instruction}</p>
        <TabsList aria-label={t.role}>
          <TabsTrigger value="student">
            <GraduationCap size={18} aria-hidden />
            {t.student}
          </TabsTrigger>
          <TabsTrigger value="teacher">
            <NotebookPen size={17} aria-hidden />
            {t.teacher}
          </TabsTrigger>
        </TabsList>
        <small>{t.note}</small>
      </div>
      <Card className="example-paper">
        <CardContent>
          <TabsContent forceMount value="student">
            <span className="example-caption">{t.demo}</span>
            <FieldSet>
              <FieldLegend>{t.prompt}</FieldLegend>
              <svg viewBox="26 0 230 148" width="230" height="148" role="img" aria-label={t.diagram}>
                <path
                  d="M91 13V118H231Z"
                  fill="#dae6ff"
                  stroke="#234bbd"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
                <path d="M91 102H107V118" fill="none" stroke="#234bbd" strokeWidth="2" />
                <path d="M91 13L231 118" stroke="#bc4a14" strokeWidth="3.3" strokeLinecap="round" />
                <g textAnchor="middle" fontSize="16" fontWeight="550" fill="#183478">
                  <text x="62" y="74">
                    3 cm
                  </text>
                  <text x="161" y="141">
                    4 cm
                  </text>
                  <text x="180" y="56" fill="#9d390c" fontSize="22">
                    ?
                  </text>
                </g>
              </svg>
              <div className="example-choices">
                {[4, 5, 7].map((n) => (
                  <Label key={n}>
                    <InputControl
                      name="sample-length"
                      type="radio"
                      value={n}
                      checked={answer === n}
                      onChange={() => setAnswer(n)}
                    />
                    {answer === n ? <CircleCheck size={17} aria-hidden /> : <Circle size={17} aria-hidden />}
                    {n} cm
                  </Label>
                ))}
              </div>
            </FieldSet>
          </TabsContent>
          <TabsContent forceMount value="teacher">
            <span className="example-caption">{t.summary}</span>
            <h3>{t.prompt}</h3>
            <dl>
              <div>
                <dt>{t.answer}</dt>
                <dd>{answer ? answer + ' cm' : t.empty}</dd>
              </div>
              <div>
                <dt>{t.key}</dt>
                <dd>5 cm</dd>
              </div>
            </dl>
            <div className="example-explanation">
              {answer && <strong>{answer === 5 ? t.match : t.different}</strong>}
              <p>{t.math}</p>
            </div>
          </TabsContent>
        </CardContent>
      </Card>
    </Tabs>
  );
}
