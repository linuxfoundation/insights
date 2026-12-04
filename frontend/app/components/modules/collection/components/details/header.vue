<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div
    :style="headerBackgroundStyle"
    class="z-50"
  >
    <section
      class="container pt-3 md:pt-5 pb-3"
      :class="scrollTop > 250 ? 'md:pb-5' : 'md:pb-12'"
    >
      <!-- Mobile top row: back link + action icons -->
      <div
        class="flex md:hidden items-center justify-between transition-all"
        :class="scrollTop > 250 ? 'mb-0' : 'mb-4'"
      >
        <nuxt-link
          :to="{ name: collectionTab?.route }"
          class="ease-linear transition-all items-center gap-1.5 inline-flex text-neutral-500"
        >
          <lfx-icon
            name="angle-left"
            :size="14"
          />
          <span
            class="text-sm font-medium transition-all"
            :class="scrollTop > 250 ? 'hidden' : 'block'"
          >
            {{ collectionTab?.detailsLabel }}
          </span>
        </nuxt-link>

        <div
          v-if="props.collection && !loading"
          class="flex items-center gap-2"
        >
          <!-- Clone + Like only for non-my-collections -->
          <template v-if="props.type !== CollectionTypeEnum.MY_COLLECTIONS">
            <lfx-icon-button
              v-if="!!user"
              icon="clone"
              type="outline"
              size="medium"
              @click="handleClone"
            />
            <like-button
              :collection="props.collection"
              button-type="outline"
              :hide-count="true"
              class="!rounded-full !w-9 !h-9 !p-0"
            />
          </template>
          <lfx-icon-button
            icon="share-nodes"
            type="outline"
            size="medium"
            @click="handleShare"
          />
          <lfx-dropdown
            v-if="props.type === CollectionTypeEnum.MY_COLLECTIONS"
            placement="bottom-end"
            :class="isDeleting ? 'opacity-50 cursor-not-allowed' : ''"
            :disabled="isDeleting"
          >
            <template #trigger>
              <lfx-icon-button
                icon="ellipsis"
                type="outline"
                size="medium"
              />
            </template>
            <lfx-dropdown-item @click.stop.prevent="handleEdit">
              <lfx-icon
                name="pencil"
                :size="16"
                class="text-neutral-600"
              />
              Edit collection
            </lfx-dropdown-item>
            <lfx-dropdown-item @click.stop.prevent="handleDelete">
              <lfx-icon
                name="trash"
                :size="16"
                class="!text-negative-500"
              />
              <span class="text-negative-500">Delete collection</span>
            </lfx-dropdown-item>
          </lfx-dropdown>
        </div>
      </div>

      <!-- Desktop back link (expanded state: its own row above the title) -->
      <div
        v-if="scrollTop <= 250"
        class="transition-all hidden md:block mb-6"
      >
        <nuxt-link
          :to="{ name: collectionTab?.route }"
          class="ease-linear transition-all items-center gap-1.5 inline-flex"
        >
          <lfx-icon
            name="angle-left"
            class="text-neutral-500"
            :size="16"
          />
          <span class="text-sm text-neutral-500 font-medium">
            {{ collectionTab?.detailsLabel }}
          </span>
        </nuxt-link>
      </div>

      <div class="transition-all ease-linear flex flex-col">
        <!-- Title row: logo + title (left) + action buttons (right, desktop only) -->
        <div class="flex justify-between gap-x-5 md:gap-x-15 flex-grow flex-col lg:flex-row items-start w-full">
          <div
            class="flex-grow flex w-full"
            :class="
              scrollTop > 250 ? 'flex-row gap-3 items-center' : 'flex-col md:flex-row md:items-stretch gap-3 md:gap-8'
            "
          >
            <!-- Compact-only: back arrow inline with title, vertically centered -->
            <nuxt-link
              v-if="scrollTop > 250"
              :to="{ name: collectionTab?.route }"
              class="hidden md:flex items-center shrink-0"
            >
              <lfx-icon
                name="angle-left"
                class="text-neutral-500"
                :size="16"
              />
            </nuxt-link>
            <div
              v-if="loading || props.collection?.logoUrl"
              class="shrink-0 flex items-center justify-start"
              :class="scrollTop > 250 ? 'h-8 md:h-10' : 'h-12 md:h-30'"
            >
              <img
                v-if="props.collection?.logoUrl"
                :src="props.collection?.logoUrl"
                alt="Collection image"
                width="120"
                height="120"
                fetchpriority="high"
                decoding="async"
                :class="scrollTop > 250 ? 'h-8 w-8 md:h-10 md:w-10' : 'h-12 md:h-30 w-auto'"
              />
              <lfx-skeleton
                v-else
                :class="scrollTop > 250 ? 'h-8 w-8 md:h-10 md:w-10' : 'h-12 w-12 md:h-30 md:w-30'"
                class="rounded-md"
              />
            </div>
            <div class="w-full flex flex-col justify-center min-w-0">
              <!-- Mobile only: visibility badge above title for my-collections -->
              <div
                v-if="props.type === CollectionTypeEnum.MY_COLLECTIONS && props.collection && scrollTop <= 250"
                class="flex md:hidden items-center gap-1.5 mb-2"
              >
                <lfx-icon
                  :name="props.collection.isPrivate ? 'lock' : 'globe'"
                  :size="14"
                  :class="props.collection.isPrivate ? 'text-neutral-900' : 'text-accent-500'"
                />
                <span
                  class="text-sm font-medium"
                  :class="props.collection.isPrivate ? 'text-neutral-900' : 'text-accent-500'"
                >
                  {{ props.collection.isPrivate ? 'Private' : 'Public' }}
                </span>
              </div>
              <lfx-skeleton
                v-if="loading"
                width="80%"
                class="rounded-sm"
                :class="scrollTop > 250 ? 'h-6 md:h-9' : 'h-9 md:h-13'"
              />
              <h1
                v-else-if="props.collection"
                class="font-secondary font-light transition-all text-neutral-900"
                :class="
                  scrollTop > 250
                    ? 'text-lg md:text-2xl md:leading-9 truncate'
                    : 'text-3xl md:text-4xl md:leading-[56px]'
                "
              >
                {{ props.collection.name }}
              </h1>
            </div>
          </div>

          <!-- Desktop action buttons (next to title) -->
          <div
            v-if="props.collection && !loading"
            class="hidden md:flex transition-all ease-linear items-center gap-4 lg:w-auto shrink-0 mt-4 lg:mt-0"
          >
            <lfx-toggle
              v-if="scrollTop > 250 && isProjectsTab"
              v-model="isOnlyLFProjects"
            >
              Only Linux Foundation projects
            </lfx-toggle>
            <div class="flex items-center gap-3">
              <lfx-tooltip
                v-if="!!user"
                content="Duplicate collection"
              >
                <lfx-icon-button
                  icon="clone"
                  type="outline"
                  class="shadow-sm"
                  @click="handleClone"
                />
              </lfx-tooltip>
              <lfx-button
                v-if="!!user && props.type === CollectionTypeEnum.MY_COLLECTIONS"
                type="outline"
                class="!rounded-full shadow-sm"
                @click="handleEdit"
              >
                <lfx-icon name="pencil" />
                Edit Collection
              </lfx-button>
              <nuxt-link
                v-if="isFoundation && props.collection"
                :to="foundationWrappedRoute(props.collection.slug)"
              >
                <lfx-button
                  type="primary"
                  class="!rounded-full !text-nowrap"
                >
                  <lfx-icon name="gift" />
                  2026 Wrapped
                </lfx-button>
              </nuxt-link>
              <like-button
                v-if="props.type !== CollectionTypeEnum.MY_COLLECTIONS"
                :collection="props.collection"
                button-type="outline"
                class="!rounded-full shadow-sm"
              />
              <lfx-button
                v-if="scrollTop <= 250"
                type="outline"
                class="!rounded-full shadow-sm"
                @click="handleShare"
              >
                <lfx-icon name="share-nodes" />
                Share
              </lfx-button>
              <lfx-icon-button
                v-else
                icon="share-nodes"
                type="outline"
                class="shadow-sm"
                @click="handleShare"
              />

              <lfx-dropdown
                v-if="props.type === CollectionTypeEnum.MY_COLLECTIONS"
                placement="bottom-end"
                :class="isDeleting ? 'opacity-50 cursor-not-allowed' : ''"
                :disabled="isDeleting"
              >
                <template #trigger>
                  <lfx-icon-button
                    icon="ellipsis"
                    type="transparent"
                    class="!text-neutral-900"
                  />
                </template>
                <lfx-dropdown-item @click.stop.prevent="handleDelete">
                  <lfx-icon
                    name="trash"
                    :size="16"
                    class="!text-negative-500"
                  />
                  <span class="text-negative-500">Delete</span>
                </lfx-dropdown-item>
              </lfx-dropdown>
            </div>
          </div>
        </div>

        <!-- Loading placeholder keeps meta-row height reserved so data resolution doesn't reflow the page -->
        <div
          v-if="loading"
          :class="scrollTop > 250 ? 'h-0 opacity-0 invisible pt-0' : 'h-auto opacity-100 visible mt-3 md:mt-10'"
          class="flex items-center gap-2 w-full transition-all ease-linear"
        >
          <lfx-skeleton
            height="1.25rem"
            width="14rem"
            class="rounded-sm"
          />
        </div>
        <!-- Owner + project count + LF toggle (desktop only for toggle) -->
        <div
          v-if="!loading && props.collection"
          :class="scrollTop > 250 ? 'h-0 opacity-0 invisible pt-0' : 'h-auto opacity-100 visible mt-2'"
          class="flex items-center gap-2 justify-between w-full flex-wrap transition-all ease-linear"
        >
          <div class="flex items-center gap-1 md:gap-2 flex-wrap">
            <collection-owner :collection="props.collection" />
            <span
              v-if="props.collection.updatedAt"
              class="text-xs md:text-sm leading-4 md:leading-5 text-[#62748e]"
            >
              ・ Updated
              <span class="md:hidden">{{ formatDate(props.collection.updatedAt, 'dd MMM') }}</span>
              <span class="hidden md:inline">{{ formatDate(props.collection.updatedAt, 'dd MMM yyyy') }}</span>
            </span>
            <!-- Mobile only: like count for my-collections, preceded by dot -->
            <div
              v-if="props.type === CollectionTypeEnum.MY_COLLECTIONS"
              class="flex md:hidden items-center gap-1 whitespace-nowrap"
            >
              <span class="text-neutral-600">・</span>
              <div class="flex items-center gap-1.5">
                <lfx-icon
                  name="hearts"
                  :size="16"
                  class="text-neutral-500"
                />
                <span class="text-xs leading-4 text-neutral-600">
                  {{ formatNumberShort(props.collection.likeCount ?? 0) }}
                </span>
              </div>
            </div>
          </div>
        </div>

        <!-- Description paragraph -->
        <div
          :class="scrollTop > 250 ? 'h-0 opacity-0 invisible pt-0' : 'h-auto opacity-100 visible mt-1 md:mt-3'"
          class="w-full transition-all ease-linear"
        >
          <div
            v-if="loading"
            class="flex flex-col gap-1.5"
          >
            <lfx-skeleton
              height="1rem"
              width="100%"
              class="rounded-sm"
            />
            <lfx-skeleton
              height="1rem"
              width="60%"
              class="rounded-sm"
            />
          </div>
          <p
            v-else-if="props.collection"
            class="text-sm md:text-body-1 text-neutral-600 line-clamp-2 md:line-clamp-none"
          >
            {{ props.collection.description }}
          </p>
        </div>

        <!-- Aggregate metrics row + LF toggle (desktop only for toggle) -->
        <div
          v-if="showMetricsRow"
          :class="scrollTop > 250 ? 'h-0 opacity-0 invisible pt-0' : 'h-auto opacity-100 visible mt-10'"
          class="w-full flex items-center justify-between gap-2 flex-wrap transition-all ease-linear"
        >
          <lfx-collection-metrics-row
            :metrics="props.metrics"
            :loading="props.metricsLoading"
          />
          <lfx-toggle
            v-if="scrollTop <= 250 && isProjectsTab"
            v-model="isOnlyLFProjects"
            class="!hidden md:!flex"
          >
            Only Linux Foundation projects
          </lfx-toggle>
        </div>
      </div>
    </section>
  </div>

  <!-- Full-page loading overlay for delete operation -->
  <teleport to="body">
    <div
      v-if="isDeleting"
      class="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/50"
    >
      <lfx-spinner
        :size="48"
        class="text-white"
      />
      <p class="mt-4 text-white text-sm font-medium">Deleting collection...</p>
    </div>
  </teleport>
</template>

<script lang="ts" setup>
import { useQueryClient } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'nuxt/app';
import { storeToRefs } from 'pinia';
import { computed, ref } from 'vue';

import { useAuthStore } from '~/components/modules/auth/store/auth.store';
import { COLLECTIONS_API_SERVICE } from '~/components/modules/collection/services/collections.api.service';
import { useDuplicateCollectionStore } from '~/components/modules/collection/store/duplicate-collection.store';
import { useEditCollectionStore } from '~/components/modules/collection/store/edit-collection.store';
import { foundationWrappedRoute } from '~/components/modules/wrapped/config/wrapped-examples';
import CollectionOwner from '~/components/shared/components/collection-owner.vue';
import LikeButton from '~/components/shared/components/like-button.vue';
import { useConfirmStore } from '~/components/shared/modules/confirm/store/confirm.store';
import { useShareStore } from '~/components/shared/modules/share/store/share.store';
import { CollectionsEventKey } from '~/components/shared/types/events/collections';
import { LfxRoutes } from '~/components/shared/types/routes';
import { TanstackKey } from '~/components/shared/types/tanstack';
import { formatDate, formatNumberShort } from '~/components/shared/utils/formatter';
import useScroll from '~/components/shared/utils/scroll';
import LfxButton from '~/components/uikit/button/button.vue';
import LfxDropdownItem from '~/components/uikit/dropdown/dropdown-item.vue';
import LfxDropdown from '~/components/uikit/dropdown/dropdown.vue';
import LfxIconButton from '~/components/uikit/icon-button/icon-button.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import LfxSkeleton from '~/components/uikit/skeleton/skeleton.vue';
import LfxSpinner from '~/components/uikit/spinner/spinner.vue';
import useToastService from '~/components/uikit/toast/toast.service';
import { ToastTypesEnum } from '~/components/uikit/toast/types/toast.types';
import LfxToggle from '~/components/uikit/toggle/toggle.vue';
import LfxTooltip from '~/components/uikit/tooltip/tooltip.vue';
import { useTrackEvent } from '~~/composables/useTrackEvent';
import type { Collection, CollectionMetrics } from '~~/types/collection';
import type { CollectionType } from '~~/types/collection';

import { collectionTabs, headerBackground, CollectionTypeEnum } from '../../config/collection-type-config';
import LfxCollectionMetricsRow from './collection-metrics-row.vue';

const { openEditModal } = useEditCollectionStore();
const { openDuplicateModal } = useDuplicateCollectionStore();
const { openConfirmModal } = useConfirmStore();
const { showToast } = useToastService();
const { trackEvent } = useTrackEvent();
const queryClient = useQueryClient();

const authStore = useAuthStore();
const { user } = storeToRefs(authStore);

const router = useRouter();
const route = useRoute();
const { openShareModal } = useShareStore();

// The LF-projects toggle filters the Projects tab's table - it has no effect on the
// Contributors/Popularity/Development tabs, which show collection-wide aggregate widgets
// instead of a filterable project list, so it's hidden there.
const isProjectsTab = computed(() => route.name === LfxRoutes.COLLECTION);

const props = defineProps<{
  collection?: Collection;
  loading?: boolean;
  onlyLfProjects: boolean;
  type?: CollectionType;
  metrics?: CollectionMetrics;
  metricsLoading?: boolean;
}>();

// Curated collections without a category are the LF foundation groups that have a Wrapped story.
const isFoundation = computed(
  () => props.type === CollectionTypeEnum.CURATED && !!props.collection && !props.collection.categoryId,
);

const emit = defineEmits<{
  (e: 'update:onlyLfProjects', value: boolean): void;
  (e: 'updated', value: Collection): void;
}>();

const isOnlyLFProjects = computed({
  get: () => props.onlyLfProjects,
  set: (value: boolean) => {
    emit('update:onlyLfProjects', value);
  },
});

const { scrollTop } = useScroll();

const allTabs = computed(() => collectionTabs(user.value));

const collectionTab = computed(() => allTabs.value.find((tab) => tab.type === props.type) || allTabs.value[0]);
const headerBackgroundStyle = computed(() => headerBackground());

const showMetricsRow = computed(() => !props.loading && !!props.collection);

const isDeleting = ref(false);

const handleShare = () => {
  const title = `LFX Insights | Collections - ${props.collection?.name}`;

  const resolvedRoute = router.resolve({
    name: LfxRoutes.COLLECTION,
    params: { slug: props.collection?.slug },
  });
  const url = new URL(resolvedRoute.href, window.location.origin);

  openShareModal({
    url: url.toString(),
    title,
    area: props.collection?.name,
    onShare: (shareMethod) => {
      trackEvent({
        key: CollectionsEventKey.SHARE_COLLECTION,
        properties: {
          collectionId: props.collection?.id,
          shareMethod,
        },
      });
    },
  });
};

const handleEdit = () => {
  if (props.collection) {
    openEditModal({
      collection: props.collection,
      onUpdated: (collection: Collection) => {
        emit('updated', collection);
      },
    });
  }
};

const handleClone = () => {
  if (props.collection) {
    openDuplicateModal({
      collection: props.collection,
    });
  }
};

const handleDelete = () => {
  if (props.collection && !isDeleting.value) {
    try {
      openConfirmModal({
        title: 'Delete collection',
        message: `Are you sure you want to delete this collection?`,
        confirmLabel: 'Delete',
        cancelLabel: 'Cancel',
      }).then(async (result) => {
        if (result) {
          isDeleting.value = true;
          await COLLECTIONS_API_SERVICE.deleteCollection(props.collection!.id);
          trackEvent({
            key: CollectionsEventKey.DELETE_COLLECTION,
            properties: {
              collectionId: props.collection!.id,
            },
          });
          invalidateMyCollections();
          isDeleting.value = false;
          router.push({ name: LfxRoutes.COLLECTIONS_MY_COLLECTIONS });
        }
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to delete collection';
      showToast(message, ToastTypesEnum.negative);
    } finally {
      isDeleting.value = false;
    }
  }
};

const invalidateMyCollections = () => {
  queryClient.invalidateQueries({
    queryKey: [TanstackKey.MY_COLLECTIONS],
  });
};
</script>

<script lang="ts">
export default {
  name: 'LfxCollectionHeader',
};
</script>
