import { Aggregate, Category, Measurement } from '@are-we-dependent/data';
import db from '@/lib/db';
import { Frequency } from '@/lib/hhi';

export type MeasurementFrequency = Pick<
    Measurement,
    'asn' | 'as_country_code' | 'country_code' | 'as_organisation'
> & { frequency: number } & Frequency;

export type MeasurementDimension =
    | 'as_organisation'
    | 'asn'
    | 'as_country_code'
    | 'country_code'
    | 'data'
    | 'domain_name';

export interface DimensionConfig {
    /** Measurement column to group by. */
    field: MeasurementDimension;
    /** Optional second column used when the primary field is null. */
    fallback?: MeasurementDimension;
    /** Label used when both the primary and fallback fields are null. */
    unmeasuredLabel?: string;
    /** Column checked for null when excluding unmeasured rows. Defaults to `asn`. */
    measuredField?: MeasurementDimension;
}

export interface FrequencyConfig {
    type?: string;
    region?: string;
    category?: string;
    sector?: string;
    /** Legacy shorthand for selecting a measurement dimension. */
    groupBy?: 'as_organisation' | 'asn' | 'as_country_code';
    dimension?: DimensionConfig;
    includeUnmeasured?: boolean;
}

const DIMENSION_PRESETS: Record<MeasurementDimension, DimensionConfig> = {
    as_organisation: {
        field: 'as_organisation',
        unmeasuredLabel: 'Onbekend',
    },
    asn: {
        field: 'asn',
        unmeasuredLabel: 'NULL',
    },
    as_country_code: {
        field: 'as_country_code',
        unmeasuredLabel: 'Onbekend',
    },
    country_code: {
        field: 'country_code',
        unmeasuredLabel: 'Onbekend',
    },
    data: {
        field: 'data',
        unmeasuredLabel: 'Onbekend',
    },
    domain_name: {
        field: 'domain_name',
        unmeasuredLabel: 'Onbekend',
    },
};

function resolveDimension(config: FrequencyConfig): DimensionConfig {
    const field = config.dimension?.field ?? config.groupBy ?? 'as_organisation';
    return {
        ...DIMENSION_PRESETS[field],
        ...config.dimension,
    };
}

export async function getFrequencySet(config: FrequencyConfig): Promise<MeasurementFrequency[]> {
    return config.category === Category.DotNL
        ? await getAggregateFrequency(config)
        : await getMeasurementFrequency(config);
}

/**
 * Return the frequency of a measurement dimension within a dataset, optionally
 * filtered by type, region, category and/or sector. Defaults to AS organisation.
 */
export async function getMeasurementFrequency(config: FrequencyConfig) {
    const { type, region, category, sector, includeUnmeasured = false } = config;
    const dimension = resolveDimension(config);
    const field = `org_measurements.${dimension.field}`;
    const selectField = dimension.fallback
        ? `COALESCE(${field}, org_measurements.${dimension.fallback})`
        : field;
    const unmeasuredLabel = dimension.unmeasuredLabel ?? 'Onbekend';

    // Always start from organizations - this is more comprehensive
    let orgQuery = db.manager
        .createQueryBuilder()
        .select([
            "organisation.slug AS org_slug",
            "organisation.name AS org_name",
            "url.url AS url"
        ])
        .from("organisation", "organisation")
        .leftJoin("url", "url", "organisation.slug = url.organisation")
        .leftJoin(
            "organisation_classification",
            "organisation_classification",
            "organisation.slug = organisation_classification.organisation"
        );

    if (region) {
        orgQuery = orgQuery.andWhere("organisation_classification.region = :region", { region });
    }
    if (category) {
        orgQuery = orgQuery.andWhere("organisation_classification.category = :category", { category });
    }
    if (sector) {
        orgQuery = orgQuery.andWhere("organisation_classification.sector = :sector", { sector });
    }

    // Subquery for latest measurements per URL
    let latestMeasurementsSubquery = db.manager
        .createQueryBuilder()
        .select([
            "measurement.id AS id",
            "measurement.asn AS asn",
            "measurement.as_country_code AS as_country_code",
            "measurement.as_organisation AS as_organisation",
            "measurement.data AS data",
            "measurement.country_code AS country_code",
            "measurement.domain_name AS domain_name",
            "measurement.url AS url",
            "ROW_NUMBER() OVER (PARTITION BY measurement.url ORDER BY measurement.created_at DESC) AS rn"
        ])
        .from(Measurement, "measurement");

    if (type) {
        latestMeasurementsSubquery = latestMeasurementsSubquery.andWhere("measurement.type = :type", { type });
    }

    // Join organizations with their latest measurements
    const orgWithMeasurementsQuery = db.manager
        .createQueryBuilder()
        .select([
            "orgs.org_slug",
            "orgs.org_name",
            "orgs.url",
            "latest_measurements.asn",
            "latest_measurements.as_country_code",
            "latest_measurements.as_organisation",
            "latest_measurements.data",
            "latest_measurements.country_code",
            "latest_measurements.domain_name"
        ])
        .from(`(${orgQuery.getQuery()})`, "orgs")
        .leftJoin(
            `(${latestMeasurementsSubquery.getQuery()})`,
            "latest_measurements",
            "orgs.url = latest_measurements.url AND latest_measurements.rn = 1"
        )
        .setParameters({
            ...orgQuery.getParameters(),
            ...latestMeasurementsSubquery.getParameters()
        });

    let result = db.manager
        .createQueryBuilder()
        .select([
            `COALESCE(${selectField}, :unmeasuredLabel) AS category`,
            `COALESCE(org_measurements.asn, NULL) AS asn`,
            `COALESCE(org_measurements.as_country_code, NULL) AS as_country_code`,
            `COALESCE(org_measurements.as_organisation, :unmeasuredLabel) AS as_organisation`,
            `COALESCE(org_measurements.country_code, NULL) AS country_code`,
            "COUNT(*) AS frequency"
        ])
        .from(`(${orgWithMeasurementsQuery.getQuery()})`, "org_measurements")
        .setParameters({
            ...orgWithMeasurementsQuery.getParameters(),
            unmeasuredLabel,
        });

    // Filter out unmeasured organizations if not requested
    if (!includeUnmeasured) {
        result = result.where(
            `org_measurements.${dimension.measuredField ?? 'asn'} IS NOT NULL`
        );
    }

    result = result
        .groupBy(`COALESCE(${selectField}, :unmeasuredLabel)`)
        .orderBy("frequency", "DESC");

    // Retrieve all frequencies
    const frequencies = (await result.getRawMany()) as MeasurementFrequency[];

    // Calculate the sum of all returned frequencies
    const sum = frequencies.reduce((sum, f) => sum + f.frequency, 0);

    // Use that to calculate ratios
    return frequencies.map((f) => ({
        ...f,
        category: String(f.category),
        ratio: f.frequency / sum,
    })) as MeasurementFrequency[];
}

/**
 * Retrieve the latest aggregate records for a particular type.
 */
export async function getAggregateFrequency({ type }: FrequencyConfig) {
    const subQuery = db.getRepository(Aggregate)
        .createQueryBuilder('aggregate')
        .select("MAX(date)", "latestDate")
        .where("aggregate.type = :type", { type });

    const query = db.manager.getRepository(Aggregate)
        .createQueryBuilder('aggregate')
        .select([
            "type",
            "label AS category",
            "quantity AS frequency",
            "fraction AS ratio",
            "asn",
            "as_organisation",
            "as_country_code",
        ])
        .where('aggregate.type = :type', { type })
        .andWhere(`aggregate.date = (${subQuery.getQuery()})`)
        .setParameters(subQuery.getParameters()) // Ensure parameters are correctly passed

    return query.getRawMany() as Promise<MeasurementFrequency[]>;
}
