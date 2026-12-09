---
draft: false
date: 2026-12-08
categories:
  - Code
  - Python
authors:
  - ianwhalen
slug: decisions-blitzrank
---

# Reranking with Blitzrank and decision models

Continuing on with a few posts around information retrieval, this post discusses Blitzrank, a cool algorithm for reranking and a little experiment I was inspired to do.

The code used to create the experimental results for this post can be found [here](https://github.com/iwhalen/blitzrank-testing). My fork of Blitzrank can be found [here](https://github.com/iwhalen/BlitzRank).

<!-- more -->

## Introduction

I'm excited about this one! Decision models are really cool and Blitzrank is a super interesting algorithm for reranking.

More and more I have been seeing search / information retrieval as an area of least sin in the AI hype cycle. Search is such a good product market fit for LLMs and agents. 

Anyway, let's get into it.

### Impetus

Credit where credit is due, this wasn't entirely my idea. 

I watched a talk put on by some search experts[^which-experts] discussing this topic. If you'd like to watch that first, go [here](
https://maven.com/p/98adc9/making-blitz-rank-15x-faster-with-jev).

The summary of the talk is that:

- Blitzrank is really cool
- Jev (decision models) make Blitzrank 15x faster
- No significant performance (nDCG@10) drop across a set of benchmarks

Again, go watch it and check out other similar talks on Maven. The content can often be quite good.

### Decision models

I have [written](./0020_relevance_bench.md) [about](./0018_jev_pseudo_relevance.md) applying decision models in the past. If you're not up to date, you should be!

Some reading on this topic is the [original Jev announcement](https://typesafe.ai/blog/introducing-system-one-models-and-jev), [Cloudflare's Clef blog](https://blog.cloudflare.com/clef-decision-models), and some [discussion](https://anth.us/articles/can-you-trust-jev-confidence/) on decision model output probabilities.

These models are great. Neolabs keep pumping out new ones[^subq] since they are often relatively low parameter counts. Not that they are easier to train (I assume), but they are not so expensive and they often start from a well known base model like the Qwen series. Prices are going down and performance is going up. It is a really great area to watch. 

Luckily, a good amount of the high performers are available in [OpenRouter](https://openrouter.ai/models?output_modalities=decisions). 

In practice, if you're using a regular, generative LLM for a task like classification, routing, data labelling, or similar, consider a decision model. More explicitly, if your LLM output is structured like this:

```python
from pydantic import BaseModel, Field

class ModelOutput(BaseModel):
  judgment: bool = Field(..., description="Boolean judgment on input.")
```

A decision model could be a good alternative[^evals].

### Blitzrank

[Blitzrank](https://blitzrank.ai/)[^lol] is an algorithm used for reranking. It operates off the some interesting graph theory that I can't say I have taken the time to fully understand. Perhaps in another blog post.

The goal of reranking is to get the top entries from a list of $n$ documents. This is used commonly in retrieval for search systems or even RAG pipelines. The most naive possible way is to compare all $\binom{n}{2}$ entries in the list, make a relevance judgment on them based on a query, and output the best $k$. 

There are lots of smarter ways to do this, and Blitzrank seems to be the best at the moment.

The main idea is that one can obtain much better performance (cost, latency, and accuracy) by just taking small subset "tournaments" of your $n$ elements. Those tournaments then define partial orderings of the elements. Further tournaments are then used to break ties and eventually define the best $k$ elements.

These tournaments are resolved through various reranking methods themselves. The Blitzrank paper uses an approach called [RankGPT](https://arxiv.org/abs/2304.09542). This ranks tournament competitors "listwise". Meaning, for a list of input documents `[1]`, `[2]`, `[3]`, `[4]`, the output looks like:

```
[4] > [3] > [1] > [2]
```

Where `[a] > [b]` means document `[a]` is more relevant than document `[b]`. 

When applying decision models, choice is pairwise (read on for specifics). So, the decision model sees all $\binom{k}{2}$ pairs in the tournament. We then use that for an ordering that determines the winners of the tournament. This can be done a couple ways with decision models.

This surely has butchered the idea, so please read the [paper](https://arxiv.org/abs/2602.05448) or just read the [code](https://github.com/ContextualAI/BlitzRank) if you care. 

## Questions

So, why are we here?

### Jev supremacy

Jev is certainly the most well known decision model. There are tons more models that, in some cases, perform better than Jev. 

So, my first question is:

> How much better is the current SOTA[^current-sota] decision model than Jev on reranking tasks with Blitzrank?

### To noul or not to noul

My next question is a little more complex. In the talk this post was inspired by, the speaker used ["choice"](https://docs.typesafe.ai/primitives/choice) question types for their calls to Jev. 

This means, the model has to _choose_ between two different criteria in its output. When judging the tournament pairs, the model sees this request:

```python
{
  "model": "jev-latest",
  "state": """Query: Mars sparks Antarctic interest\n\n
      Doc 1: RT @ABSCBNNewsLife: NASA photos spark discussions on...\n\n
      ...
      Doc 10: New projects in Buchanan spark interest in the small...""",
  "questions": {
    "pair_1_2": {
      "type": "choice",
      "instructions": "Between Doc 1 and Doc 2, which is more relevant to the query?",
      "criteria": {"left": "Doc 1", "right": "Doc 2"}
    },
    "pair_1_3": {
      "type": "choice",
      "instructions": "Between Doc 1 and Doc 3, which is more relevant to the query?",
      "criteria": {"left": "Doc 1", "right": "Doc 3"}
    },
    # ... 42 more questions, one per pair...
    "pair_9_10": {
      "type": "choice",
      "instructions": "Between Doc 9 and Doc 10, which is more relevant to the query?",
      "criteria": {"left": "Doc 9", "right": "Doc 10"}
    }
  }
}
```

And the output looks like this: 

```python
{
  "model": "jev-latest",
  "answers": {
    "pair_1_2": {
      "type": "choice",
      "choice": "left",
      "probabilities": {"left": 0.91, "right": 0.09},
      "confidence": 0.82
    },
    "pair_1_3": {
      "type": "choice",
      "choice": "right",
      "probabilities": {"left": 0.27, "right": 0.73},
      "confidence": 0.46
    },
    # ... 42 more answers, one per pair...
    "pair_9_10": {
      "type": "choice",
      "choice": "left",
      "probabilities": {"left": 0.55, "right": 0.45},
      "confidence": 0.10
    }
  },
  "usage": {"input_tokens": ..., "output_tokens": ...}
}
```

I'm not exactly sure how the internals work. But, for a traditional neural network classifier, you would have a softmax output over the two choices and this `"confidence"` is then difference between  the two probabilities.   

Another option here is binary, yes/no questions. In Jev language, this is called a ["noul"](https://docs.typesafe.ai/primitives/noul)[^noul-hate].

In the noul case, the input looks something like:

```python
{
  "model": "jev-latest",
  "state": """Query: Mars sparks Antarctic interest\n\n
      Doc 1: RT @ABSCBNNewsLife: NASA photos spark discussions on...\n\n
      ...
      Doc 10: New projects in Buchanan spark interest in the small...""",
  "questions": {
    "pair_1_2": {
      "type": "noul",
      "instructions": "Is Doc 1 more relevant to the query than Doc 2?"
    },
    "pair_1_3": {
      "type": "noul",
      "instructions": "Is Doc 1 more relevant to the query than Doc 3?"
    },
    # ... 42 more questions, one per pair...
    "pair_9_10": {
      "type": "noul",
      "instructions": "Is Doc 9 more relevant to the query than Doc 10?"
    }
  }
}
```

Instead of choosing between two outcomes, the model just outputs the probability the outcome is true:

```python
{
  "model": "jev-latest",
  "answers": {
    "pair_1_2": {"type": "noul", "noul": 0.91},
    "pair_1_3": {"type": "noul", "noul": 0.27},
    # ... 42 more answers, one per pair...
    "pair_9_10": {"type": "noul", "noul": 0.55}
  },
  "usage": {"input_tokens": ..., "output_tokens": ...}
}
```

The choice is essentially the same, but I suspect that the noul-based approach may have some kind of benefit.

My second question is then:

> Does noul have any advantage over choice-type questions on reranking tasks with Blitzrank?

## Results

I didn't completely replicate the results from the talk this work is based on. My setup is a little simpler[^money].

The models compared here are:

- Jev 1.14
- d1.3-ultra as our SOTA comparison
- GPT-6 luna[^luna-reasoning] as a familiar control

For Jev and d1.3-ultra, each also was run with the "choice" and "noul" approach. From here on, I call the noul approach "boolean"[^boolean-note]. 

The datasets I used are:

- MS MARCO DL19
- TREC-COVID
- Webis-Touche 2020
- TREC-News

The thinking here was to have a minimal setup with a good spread across domains of data.

Then, we'll compare the models across cost, latency, and performance measured by nDCG@10.

For the exact scripts, see the experiment repo: [https://github.com/iwhalen/blitzrank-testing](https://github.com/iwhalen/blitzrank-testing)

The overall results are as follows:

| model | method | avg nDCG@10 | cost | time |
|---|---|---:|---:|---:|
| d1.3-ultra | boolean | 0.6431 | $0.7471 | 11m 35s |
| d1.3-ultra | choice | 0.6393 | $0.8293 | 12m 23s |
| Jev 1.14 | choice | 0.6197 | $0.9508 | 1m 58s |
| Jev 1.14 | boolean | 0.6177 | $0.7462 | 1m 42s |
| GPT-6 luna | RankGPT | 0.6139 | $2.0666 | 39m 45s |

Where average nDCG is the macro average across all tasks. This is more or less acceptable since the datasets have a similar number of queries.

For deep dives on each metric, keep reading. 

### nDCG@10

First is good old normalized discounted cumulative gain. This is the metric the Blitzrank paper and the talk I based this work on both anchor on, so we'll look at it here too.

![Graph comparing each approach by nDCG@10](../assets/decisions-blitzrank/ndcg_by_dataset.png)

We can see that d1.3-ultra has a sliver of an edge across most datasets. But the main takeaway here is that the models perform more or less similarly on all tasks.

To get a better look at significance, we can bootstrap some confidence intervals and run permutation tests to get an idea of _how_ different the approaches are.

Below is a table comparing all 10 pairings of our approaches.

| method a | method b | $\Delta$ nDCG@10 | 95% CI | p-value |
|---|---|---:|---:|---:|
| d1.3-ultra (boolean) | d1.3-ultra (choice) | +0.0038 | [-0.0055, +0.0132] | 0.4333 |
| d1.3-ultra (boolean) | Jev 1.14 (boolean) | +0.0254 | [+0.0103, +0.0401] | 0.0009 |
| d1.3-ultra (boolean) | Jev 1.14 (choice) | +0.0234 | [+0.0083, +0.0384] | 0.0027 |
| d1.3-ultra (boolean) | GPT-6 luna (RankGPT) | +0.0292 | [+0.0133, +0.0450] | 0.0004 |
| d1.3-ultra (choice) | Jev 1.14 (boolean) | +0.0216 | [+0.0074, +0.0358] | 0.0033 |
| d1.3-ultra (choice) | Jev 1.14 (choice) | +0.0196 | [+0.0056, +0.0335] | 0.0065 |
| d1.3-ultra (choice) | GPT-6 luna (RankGPT) | +0.0254 | [+0.0101, +0.0407] | 0.0016 |
| Jev 1.14 (boolean) | Jev 1.14 (choice) | -0.0020 | [-0.0129, +0.0086] | 0.7153 |
| Jev 1.14 (boolean) | GPT-6 luna (RankGPT) | +0.0038 | [-0.0120, +0.0196] | 0.6485 |
| Jev 1.14 (choice) | GPT-6 luna (RankGPT) | +0.0059 | [-0.0064, +0.0179] | 0.3647 |

We can see that d1.3-ultra scores ~0.02 points of average nDCG@10 better than Jev and GPT-6 luna. We can see from the permutation test p-values that the difference is significant. But, the magnitude is quite small. Whereas Jev is not significantly better than luna.

Also, boolean vs. choice for the same decision model never has a significant difference. Perhaps this is to be expected. They are essentially the same task. So, their semantic meanings would be handled well by the LLM regardless of the output head.

### Cost

Before looking at these results, let's remind ourselves of the token costs for each model in US dollars:

| model | input ($/1M tok) | output ($/1M tok) |
|---|---:|---:|
| Jev 1.14 | $0.042 | $0.00 |
| d1.3-ultra | $0.042 | $0.00 |
| GPT-6 luna | $0.10 | $0.50 |

Of course, luna has output token costs as it is a standard reasoning LLM[^luna].

Below is the total cost of evaluating a model on a dataset.

![Graph comparing each approach by cost](../assets/decisions-blitzrank/cost_by_dataset.png)

Of course, the results are a little more obvious here. The tasks are the same and our decision models cost about the same. Slight fluctuations are likely due to tokenizer differences.

The interesting piece here is the comparison between boolean and choice.

| method a | method b | $\Delta$ $/query | 95% CI | p-value |
|---|---|---:|---:|---:|
| d1.3-ultra (boolean) | d1.3-ultra (choice) | -0.0004 | [-0.0004, -0.0004] | 5e-06 |
| Jev 1.14 (boolean) | Jev 1.14 (choice) | -0.0011 | [-0.0011, -0.0010] | 5e-06 |

We can see in both cases that using the boolean approach is cheaper. The difference is of course small. 

But, in a real system, this could add up quickly! If thousands of queries are being evaluated a day, formulating this problem with the boolean approach seems like an obvious choice.

### Latency

Finally, we'll take a look at latency. Below is the total time taken to evaluate an approach on a dataset.

![Graph comparing each approach by latency](../assets/decisions-blitzrank/latency_by_dataset.png)

Of course, luna takes a really long time since it outputs reasoning tokens before generating an answer.

The total runtimes we see above involve query-level parallelism. To get at what we really care about, we'll compare our boolean vs. choice approaches at a per-query granularity.

| method a | method b | $\Delta$ s/query | 95% CI | p-value |
|---|---|---:|---:|---:|
| d1.3-ultra (boolean) | d1.3-ultra (choice) | -1.0891 | [-1.2675, -0.9151] | 5e-06 |
| Jev 1.14 (boolean) | Jev 1.14 (choice) | -0.3359 | [-0.3741, -0.2978] | 5e-06 |

Due to parallelism, the query-level latency difference doesn't really come across as dramatically when looking at overall benchmark latency. 

At the query level though, we see about a 1 second difference in d1.3-ultra and a 0.3 second difference in Jev.

One potential explanation is caching. In my test scripts, choice models always run before boolean. A more fair test might interleave them and run each query multiple times. Due to Blitzrank's (and my own) setup, this would take a bit of work. 

A simpler check would be to just swap the ordering in the evaluation. 

Results from rerunning the decision models look like this: 

| method a | method b | $\Delta$ s/query | 95% CI | p-value |
|---|---|---:|---:|---:|
| d1.3-ultra (boolean) | d1.3-ultra (choice) | -0.7062 | [-0.8651, -0.5494] | 5e-06 |
| Jev 1.14 (boolean) | Jev 1.14 (choice) | -0.1462 | [-0.2002, -0.0840] | 5e-06 |

This still points to boolean being much faster. However, there is quite a lot of variance in runtime. Given we're using APIs through OpenRouter, there's plenty of sources of this variance.

If we _really_ cared about latency checks we could directly call the providers' APIs and run each task 5-10 times. I don't... maybe you do! 

## Conclusion

What did we learn?

A decision model is likely to always be faster and at most equally expensive compared to a generative model on this sort of task.

Also, one should prefer noul/predicate/boolean outputs when doing pairwise ranking tasks.

This analysis isn't perfect. The queries from the different datasets need more or less effort depending on the task. A better approach would be to break everything out by dataset. However, that would be a lot of numbers in an already number-heavy blog post.

It is a shame that Blitzrank isn't more popular. The paper is by a few folks from [Contextual AI](https://contextual.ai/) and was [published](https://icml.cc/virtual/2026/poster/62762) at ICML 2026[^open-review]. I'm not sure where the algorithm belongs, but I'd love to see it more widely appreciated. The repo doesn't seem to be maintained, but maybe there's a popular information retrieval library it could be a part of?

If you liked this post, see my similar posts [here](./0020_relevance_bench.md) and [here](./0018_jev_pseudo_relevance.md).

Thanks for reading!

[^which-experts]: Specifically, the hosts were [Doug Turnbull](https://softwaredoug.com/) and [Trey Grainger](https://www.treygrainger.com/), two longtime search experts. The speaker was [Collin Prather](https://collinprather.com/), a software engineer from Splice.

[^subq]: Just today, SubQ [announced](https://subq.ai/snap) its new Snap 1.3 decision model. This model, if you believe in benchmarks anymore, is currently topping Artificial Analysis's [decision index](https://artificialanalysis.ai/evaluations/artificial-analysis-decision-index). I doubt the difference between the other top models is significant, but it is an ordering.

[^evals]: Subject to performance of course! In any use case, you should have good evaluation set up to measure performance. Cost and latency will likely decrease when using a decision model vs. a generative LLM. However, if accuracy plummets as well, one may need to reconsider. 

[^lol]: This is such an unfortunate name. The authors say its from blitz chess. However, I played thousands of hours of League of Legends in high school. I'm clean now. Though I can only read this as Blitz"crank", one of the classic champions from the game.

[^current-sota]: The "current SOTA" here is defined by Artificial Analysis's [decision index](https://artificialanalysis.ai/evaluations/artificial-analysis-decision-index). At the time I did this experiment, it was Liquid AI's d1.3-ultra. Liquid doesn't have a specific announcement blog for this model, but you can see all their decision models [here](https://www.liquid.ai/models?family=decision) or their OpenRouter [page](https://openrouter.ai/liquid/d1.3-ultra). If you believe the decision index, SubQ's new model has replaced d1.3-ultra. 

[^noul-hate]: I fear that I don't like the term "noul". The TypeSafe AI CEO [mentioned](https://news.ycombinator.com/item?id=49718407) it is short for "Bernoulli" as in a [Bernoulli trial](https://en.wikipedia.org/wiki/Bernoulli_trial). Coining a new term for this feels unnecessary. If I had to pick, I prefer OpenAI's [approach](https://developers.openai.com/api/docs/guides/decisions#choose-a-question-type) of calling these true/false outputs "predicates". A [predicate](https://en.wikipedia.org/wiki/Predicate_(logic)) is a term in formal logic that one can search to better understand. Searching "noul" goes right to the TypeSafe docs. Maybe that was the purpose all along? Now the different APIs out there are torn between these two naming conventions. For example, [Google's decision API](https://aistudio.google.com/docs/decisions-api) uses noul.

[^money]: I'm not made of money!

[^luna-reasoning]: This was run with default reasoning. At the time of running, luna's default is medium. I normally would use "low" for this kind of task, but the Blitzrank codebase was not really set up to handle reasoning models.

[^boolean-note]: To introduce yet another term in addition to predicate and noul :)

[^luna]: Of course, OpenAI also serves GPT-6 luna through its [decisions API](https://developers.openai.com/api/docs/guides/decisions). If you're interested in a comparison between the decision and non-decision version of GPT-6 luna, see [here](./0020_relevance_bench.md).

[^open-review]: I always find OpenReview outcomes super interesting, so [here](https://openreview.net/forum?id=dc9si7lBTY) is theirs. Interestingly, there was some discussion on ICML's automatic prompt injection watermarking.