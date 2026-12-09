<script lang="ts">
  import { controlHelp } from "./control-help";
  let { help, label, caption, min, max, step = 1, reading, disabled, format = String, commit }: {
    help?: string; label: string; caption: string; min: number; max: number; step?: number;
    reading?: number; disabled: boolean; format?: (value: number) => string;
    commit: (value: number) => Promise<void>;
  } = $props();

  let draft = $state<number>();
  const value = $derived(draft ?? reading);
  $effect(() => { if (disabled || reading === undefined) draft = undefined; });
</script>

<label class="rail-level" use:controlHelp={help}>
  <span>{caption}<output>{value === undefined ? '--' : format(value)}</output></span>
  <input type="range" aria-label={label} {min} {max} {step} value={value ?? min}
    disabled={disabled || reading === undefined}
    oninput={event => {
      const next = event.currentTarget.valueAsNumber;
      draft = next === reading ? undefined : next;
    }}
    onpointercancel={() => draft = undefined}
    onblur={() => draft = undefined}
    onchange={event => {
      const next = event.currentTarget.valueAsNumber;
      draft = undefined;
      if (!disabled && reading !== undefined && next !== reading) void commit(next);
    }}/>
</label>
