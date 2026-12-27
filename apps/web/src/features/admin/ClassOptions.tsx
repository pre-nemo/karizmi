import { SelectGroup, SelectItem } from '@/components/ui/select';
import { className, type Classroom } from './directory-data';

export function ClassOptions({ classes }: { classes: Classroom[] }) {
  const years = new Map<string, Classroom[]>();
  for (const group of classes) {
    const list = years.get(group.academic_year) ?? [];
    list.push(group);
    years.set(group.academic_year, list);
  }
  const render = (group: Classroom) => (
    <SelectItem value={group.id} key={group.id}>
      {className(group)}
    </SelectItem>
  );
  if (years.size < 2) return <>{classes.map(render)}</>;
  return (
    <>
      {Array.from(years, ([year, groups]) => (
        <SelectGroup key={year} label={year}>
          {groups.map(render)}
        </SelectGroup>
      ))}
    </>
  );
}
