<script setup lang="ts">
defineProps<{ period: string; filename: string; markdown: string }>()
</script>

<template>
  <section class="preview" aria-label="Prévia do arquivo">
    <div class="preview__meta">
      <span class="preview__period">{{ period }}</span>
      <span class="preview__file">
        <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
          <path
            d="M6 2h8l6 6v14H6z M14 2v6h6"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linejoin="round"
          />
        </svg>
        <span data-testid="export-filename">{{ filename }}</span>
      </span>
    </div>
    <pre class="preview__text" data-testid="export-preview" tabindex="0">{{ markdown }}</pre>
  </section>
</template>

<style scoped>
/* Grid item: without this, the longest Markdown line widens the whole page instead of scrolling. */
.preview {
  min-width: 0;
}

.preview__meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 4px 12px;
  margin-bottom: 8px;
  font-size: 13px;
  color: var(--muted);
}

.preview__file {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.preview__text {
  margin: 0;
  max-height: 50vh;
  overflow: auto;
  padding: 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11px;
  line-height: 1.5;
  white-space: pre;
}
</style>
