import { ContentStage } from '@/components/layout/content-stage';
import { PageHeaderSkeleton, PageSkeleton } from '@/components/dashboard/dashboard-skeletons';

export default function Loading() {
  return (
    <ContentStage>
      <PageHeaderSkeleton />
      <PageSkeleton />
    </ContentStage>
  );
}
