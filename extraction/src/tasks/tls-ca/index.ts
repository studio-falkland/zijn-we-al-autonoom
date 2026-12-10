import tls from 'node:tls';
import { PromisePool } from '@supercharge/promise-pool';
import MeasurementTask from '@/lib/task/MeasurementTask.jsx';
import { CONCURRENCY } from '@/const.js';
import lookup, { getIPInfo } from '@/lib/ipLookup.js';
import psl from 'psl';
import { resolver } from '@/lib/resolver.js';
import { DestinationDataset } from '@are-we-dependent/data';

// const url = new URL(process.argv[2]);

// const socket = tls.connect({
//     host: url.host,
//     servername: url.host,
//     port: 443,
//     ALPNProtocols: ['http/1.1'],
// })

// console.log(socket);

// socket.once('secureConnect', () => {
//     const leaf = socket.getPeerCertificate(true);
//     console.log(leaf.issuer.O);
//     console.log(leaf.issuer.C);
//     process.exit(0);
// })

export default class RetrieveTlsCa extends MeasurementTask {
    name = 'tls-ca';
    description = 'Retrieve the TLS CA for a given URL.';

    async onStart() {
        // Retrieve all URLs and update total
        const urls = await this.getAllURLs();
        this.updateTotal(urls.length);

        await PromisePool
            .withConcurrency(CONCURRENCY)
            .withTaskTimeout(5_000)
            .handleError((err) => console.error(err))
            .for(urls.map((u) => u.url))
            .process(async (url, index) => {
                try {
                    // Retrieve the tls certificate for the URL
                    const socket = tls.connect({
                        host: url,
                        servername: url,
                        port: 443,
                        ALPNProtocols: ['http/1.1'],
                    });

                    await new Promise<void>((resolve, reject) => {
                        socket.once('secureConnect', () => {
                            resolve();
                        });

                        socket.on('error', (err) => {
                            reject(err);
                        });
                    });

                    const leaf = socket.getPeerCertificate(true);
                    const issuer = leaf.issuer;
                    const country = issuer.C;
                    const provider = issuer.O;

                    await this.insertMeasurement({
                        type: DestinationDataset.TLSCA,
                        url: url,
                        data: provider,
                        country_code: country,
                    });

                } catch (e) {
                    if (e instanceof Error) {
                        await this.insertError('tls-ca', url, e);
                    }
                }

                this.updateProgress((p) => p + 1);
            });

        this.finish();
    }
}