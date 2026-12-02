<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-modal
    v-model="isModalOpen"
    width="600px"
    content-class="!overflow-hidden"
    :close-function="handleCloseAttempt"
  >
    <div class="flex flex-col gap-8 p-6 bg-white rounded-xl shadow-xl max-h-[75vh]">
      <!-- Header section -->
      <div class="flex flex-col gap-6 flex-1 min-h-0">
        <lf-create-collection-modal-header
          :step="step"
          :is-duplicate-mode="isDuplicateMode"
          :source-collection-name="sourceCollection?.name"
          @close="isModalOpen = false"
        />

        <!-- Step content -->
        <component
          :is="currentStep?.component"
          v-if="currentStep"
          ref="stepRef"
          v-model="form"
          class="flex-1 min-h-0"
        />
      </div>

      <!-- Footer -->
      <lf-create-collection-modal-footer
        :step="step"
        :can-proceed="canProceed"
        :loading="isCreating"
        @previous="previousStep"
        @next="nextStep"
        @cancel="isModalOpen = false"
        @submit="createCollection"
      />
    </div>
  </lfx-modal>
</template>

<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue';

import {
  createCollectionSteps,
  createCollectionTemplate,
  type CreateCollectionStep,
  type CreateCollectionForm,
  type CollectionProject,
  type CollectionRepository,
} from '~/components/modules/collection/config/create-collection.config';
import { COLLECTIONS_API_SERVICE } from '~/components/modules/collection/services/collections.api.service';
import { CollectionsEventKey } from '~/components/shared/types/events/collections';
import LfxModal from '~/components/uikit/modal/modal.vue';
import useToastService from '~/components/uikit/toast/toast.service';
import { ToastTypesEnum } from '~/components/uikit/toast/types/toast.types';
import { useTrackEvent } from '~~/composables/useTrackEvent';
import type { Collection } from '~~/types/collection';
import type { ProjectInsights } from '~~/types/project';

import LfCreateCollectionModalFooter from './modal-footer.vue';
import LfCreateCollectionModalHeader from './modal-header.vue';

const props = withDefaults(
  defineProps<{
    modelValue: boolean;
    sourceCollection?: Collection;
  }>(),
  {
    modelValue: false,
    sourceCollection: undefined,
  },
);

const isDuplicateMode = computed(() => !!props.sourceCollection);

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  created: [form: CreateCollectionForm];
}>();

const isModalOpen = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const { showToast } = useToastService();
const { trackEvent } = useTrackEvent();

const step = ref(0);
const form = ref<CreateCollectionForm>({ ...createCollectionTemplate, projects: [], repositories: [] });
const stepRef = ref<{ $v?: { $invalid: boolean; $touch: () => void } } | null>(null);
const isCreating = ref(false);
const isLoadingProjects = ref(false);
const completedSuccessfully = ref(false);

const steps = computed<CreateCollectionStep[]>(() => createCollectionSteps);

const initializeFromSourceCollection = async () => {
  if (!props.sourceCollection) return;

  form.value.name = `Copy of ${props.sourceCollection.name}`;
  form.value.description = '';
  form.value.visibility = 'private';

  isLoadingProjects.value = true;
  try {
    const response = await $fetch<{ data: Array<ProjectInsights> }>(
      `/api/collection/${props.sourceCollection.slug}/project-repos`,
      { params: { pageSize: 1000 } },
    );
    form.value.projects = response.data
      .filter((p) => p.type === 'project')
      .map((p): CollectionProject => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        logo: p.logoUrl || null,
      }));
    form.value.repositories = response.data
      .filter((r) => r.type === 'repo')
      .map((r): CollectionRepository => ({
        name: r.name,
        slug: r.slug,
        url: r.repoUrl,
      }));
  } catch (error) {
    console.error('Failed to load source collection projects:', error);
  } finally {
    isLoadingProjects.value = false;
  }
};

onMounted(() => {
  if (isDuplicateMode.value) {
    initializeFromSourceCollection();
  }
});

const currentStep = computed<CreateCollectionStep | null>(() => steps.value[step.value] || null);

const canProceed = computed(() => {
  if (step.value === 0) {
    return form.value.name.trim().length > 0 && form.value.description.trim().length > 0;
  }
  if (step.value === 1) {
    return form.value.projects.length > 0 || form.value.repositories.length > 0;
  }
  return true;
});

const isFormDirty = computed(() => {
  return (
    form.value.name.trim().length > 0 ||
    form.value.description.trim().length > 0 ||
    form.value.projects.length > 0 ||
    form.value.repositories.length > 0
  );
});

const handleCloseAttempt = (): boolean => {
  return !isFormDirty.value;
};

const nextStep = () => {
  if (stepRef.value?.$v) {
    stepRef.value.$v.$touch();
    if (stepRef.value.$v.$invalid) {
      return;
    }
  }
  if (step.value < steps.value.length - 1) {
    step.value += 1;
  }
};

const previousStep = () => {
  if (step.value > 0) {
    step.value -= 1;
  }
};

const isFormValid = computed(() => {
  return (
    form.value.name.trim().length > 0 &&
    form.value.description.trim().length > 0 &&
    (form.value.projects.length > 0 || form.value.repositories.length > 0)
  );
});

const createCollection = async () => {
  if (!isFormValid.value || isCreating.value) {
    return;
  }

  const payload = {
    name: form.value.name,
    description: form.value.description,
    isPrivate: form.value.visibility === 'private',
    projects: form.value.projects.map((project) => project.id),
    repositoryUrls: form.value.repositories.map((repository) => repository.url),
  };

  isCreating.value = true;

  try {
    const result = await COLLECTIONS_API_SERVICE.createCollection(payload);

    completedSuccessfully.value = true;

    if (isDuplicateMode.value) {
      trackEvent({
        key: CollectionsEventKey.DUPLICATE_COLLECTION,
        properties: {
          sourceCollectionId: props.sourceCollection?.id,
          newCollectionId: result.id,
        },
      });
    } else {
      trackEvent({
        key: CollectionsEventKey.CREATE_COLLECTION,
        properties: {
          isPrivate: payload.isPrivate,
          newCollectionId: result.id,
        },
      });
    }
    showToast('Collection created successfully!', ToastTypesEnum.positive);
    emit('created', form.value);
    isModalOpen.value = false;
  } catch (error: unknown) {
    const fetchError = error as {
      statusCode?: number;
      statusMessage?: string;
      data?: { field?: string; message?: string };
    };

    if (fetchError.statusCode === 422) {
      // Guardrail violation - navigate back to details step
      step.value = 0;
      showToast(
        fetchError.statusMessage || 'Content violates our guidelines. Please revise and try again.',
        ToastTypesEnum.negative,
      );
    } else if (fetchError.statusCode === 409) {
      step.value = 0;
      showToast('A collection with this name already exists.', ToastTypesEnum.negative);
    } else if (fetchError.statusCode === 429 || fetchError.statusCode === 503) {
      showToast(fetchError.data?.message || fetchError.statusMessage || 'Please try again.', ToastTypesEnum.negative);
    } else {
      const message = error instanceof Error ? error.message : 'Failed to create collection';
      showToast(message, ToastTypesEnum.negative);
    }
  } finally {
    isCreating.value = false;
  }
};

watch(isModalOpen, async (value) => {
  if (value) {
    if (isDuplicateMode.value) {
      await initializeFromSourceCollection();
    }
  } else {
    if (isFormDirty.value && !completedSuccessfully.value) {
      trackEvent({
        key: isDuplicateMode.value
          ? CollectionsEventKey.ABANDONED_COLLECTION_DUPLICATION
          : CollectionsEventKey.ABANDONED_COLLECTION_CREATION,
      });
    }
    completedSuccessfully.value = false;
    step.value = 0;
    form.value = { ...createCollectionTemplate, projects: [], repositories: [] };
  }
});
</script>

<script lang="ts">
export default {
  name: 'LfCreateCollectionModal',
};
</script>
