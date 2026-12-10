import FrequencyBarChart from '@/components/FrequencyBarChart';
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from '@/components/ui/breadcrumb';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import calculateHHI from '@/lib/hhi';
import { getIconForCategory } from '@/lib/icons';
import { getCategoryLabel } from '@/lib/labels';
import { Category, DestinationDataset } from '@are-we-dependent/data';
import { groups as groupArray } from 'd3-array';
import { Server } from 'lucide-react';
import { getLatestMeasurements } from '@/lib/queries';
import RatioCard from '@/components/RatioCard';
import { createPageMetadata } from '@/lib/metadata';

export async function generateStaticParams() {
    return Object.values(Category).map((category) => ({ category }));
}

export async function generateMetadata({ params }: { params: Promise<{ category: Category }> }) {
    const { category } = await params;
    // const metadata = createPageMetadata({ dataset: DestinationDataset.TLSCA, category });
    // console.log('generateMetadata', { category, metadata });
    // return metadata;
    return createPageMetadata({ dataset: DestinationDataset.TLSCA, category });
}

export default async function TLSCACategory({ params }: { params: Promise<{ category: Category }> }) {
    const { category } = await params;
    const result = await getLatestMeasurements(DestinationDataset.TLSCA, category);

    console.log('category', category);
    console.log('result', result);

    const totalFrequencies = calculateHHI(result, (r) => r.measurements[0].data).sortedFrequencies;
    const groups = groupArray(result, (r) => r.organisation.classifications[0].sector!);
    const GroupIcon = getIconForCategory(category);

    console.log('totalFrequencies', totalFrequencies);
    console.log('groups', groups);
    console.log('GroupIcon', GroupIcon);

    return (
        // <div></div>
        <div>
            <Breadcrumb>
                <BreadcrumbList>
                    <BreadcrumbItem>
                        <BreadcrumbLink href="/">Zijn we al autonoom?</BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem>
                        <BreadcrumbLink href="/tls-ca" className="flex items-center gap-2">
                            <Server className="w-3 h-3" />
                            TLS certificaten
                        </BreadcrumbLink>
                    </BreadcrumbItem>
                    <BreadcrumbSeparator />
                    <BreadcrumbItem>
                        <BreadcrumbLink href={`/tls-ca/${category}`} className="flex items-center gap-2">
                            <GroupIcon className="w-3 h-3" />
                            {getCategoryLabel(category)}
                        </BreadcrumbLink>
                    </BreadcrumbItem>
                </BreadcrumbList>
            </Breadcrumb>

            <Card className="mt-4 mb-4">
                <CardHeader>
                    <CardTitle>
                        <div className="flex gap-2 items-center">
                            <GroupIcon />
                            {getCategoryLabel(category)}
                        </div>
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <FrequencyBarChart frequencies={totalFrequencies} />
                </CardContent>
            </Card>
            <div className="flex flex-col gap-4 mt-8">
                {groups.map(([group]) => (
                    <RatioCard
                        dataset={DestinationDataset.TLSCA}
                        category={category}
                        sector={group}
                        dimension={{
                            field: 'data',
                            measuredField: 'data',
                        }}
                        key={group}
                    />
                ))}
            </div>
        </div>
    )
}