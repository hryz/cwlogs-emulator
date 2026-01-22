# Grafana support

Grafana allows querying logs insights and can be used as UI 
for troubleshooting this emulator.    

However, it appends to the provided query 2 additional fields
truncated log group and log stream names.  

Grafana on the reading side and a generic API service
emitting JSON application logs on the writing side 
will provide a good framework for validating the usefulness 
of the emulator and potentially missing crucial features.

Grafana example query:
```
fields 
    @timestamp,
    ltrim(@log) as __log__grafana_internal__,
    ltrim(@logStream) as __logstream__grafana_internal__
| fields @timestamp, @message
| sort @timestamp desc
| limit 20
```

## Missing features
- [x] Describe Log Groups API
- [x] Support `ltrim` function in the parser
- [x] Support field aliases in the parser
- [x] Support filtering by prefix if provided in DescribeLogGroups API

## Starting Grafana locally
```shell
docker pull grafana/grafana
docker run -d --name=grafana -p 3000:3000 grafana/grafana
```

## Accessing host from container
- Use `host.docker.internal` as a hostname in Grafana datasource configuration.
- Use `Access key and secret key` as Auth Provider

## Misc To do
- [x] Update integration tests to use Epoch in sec instead of ms
- [x] Update integration tests to use port 3001 (to avoid clash with Grafana port)
